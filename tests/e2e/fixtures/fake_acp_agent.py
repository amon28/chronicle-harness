# A tiny ACP agent for tests: initialize, session/new (with configOptions shaped like claude-agent-acp's: a mode,
# a model select with two models and an effort select), session/set_config_option, session/close, session/prompt
# with a streamed answer and a tool call that asks for permission first (a prompt whose last line starts with "echo "
# is only echoed back, with the session's model and effort), and the adapter's local
# "/usage" answer (its formatUsageResponse markdown).
# MCP (decision 166): session/new's mcpServers are kept; a prompt whose last line is "mcp <tool> [json args]" connects
# to the "chronicle" http server the way Claude Code's MCP client does (initialize, notifications/initialized,
# tools/list, tools/call), in a thread, and echoes what came back; "mcp-info" lists the servers and _meta it got.
# session/cancel (decision 167) ends a turn that waits on its permission question with stopReason "cancelled".
import json, os, sys, threading, time, urllib.request, urllib.error
# FAKE_ACP_STORE (decision 234): like Claude Code, sessions are kept on disk – a restarted agent can session/resume them
STORE = os.environ.get("FAKE_ACP_STORE", "")
USAGE_PLAIN = "Current session\n\u2588\u2588\u2588\u258c          27% used\nResets 11:59pm (UTC)\n\nCurrent week (all models)\n\u2588\u2588\u2588\u2588\u258c          44% used\nResets Dec 30, 5am (UTC)\n" 
def opened(how):
    """How a session was opened again, for a test to read."""
    if STORE:
        with open(STORE + ".opened", "a") as f:
            f.write(how + "\n")


def stored():
    try:
        with open(STORE) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}
def new_id():
    n = len(sessions) + len(stored()) + 1
    while "s" + str(n) in sessions or "s" + str(n) in stored(): n += 1  # (after a restart a copy got the id of a stored session)
    return "s" + str(n)
def store(sid, s):
    if STORE:
        d = stored()
        d[sid] = {k: s.get(k) for k in ("model", "effort", "sp", "spmode", "cwd")}
        d[sid]["hist"] = s.get("hist", [])  # its turns, as Claude Code keeps the transcript (a fork of a resumed session copies them)
        with open(STORE, "w") as f:
            json.dump(d, f)
out_lock = threading.Lock()
def send(o):
    with out_lock:
        print(json.dumps(o), flush=True)
pending = {}
sessions = {}
limited = set()  # the "limit-me" messages already refused once
MODELS = [{"value": "default", "name": "Default (recommended)", "description": "Opus 4.8 · Most capable"}, {"value": "sonnet", "name": "Sonnet", "description": "Sonnet 4.6 · Everyday tasks"}]
LEVELS = {"default": ["low", "medium", "high", "xhigh"], "sonnet": ["low", "medium", "high"]}
USAGE = ("## Usage\n\n> Claude max subscription usage\n\n### Limits\n\n**5-hour limit** — **32%** · Resets Nov 14, 3:00 PM UTC\n\n`██████░░░░░░░░░░░░░░`\n\n"
         "**Weekly · all models** — **61%** · Resets Nov 18, 9:00 AM UTC\n\n`████████████░░░░░░░░`\n\n**Weekly · Opus** — **12%** · Resets Nov 18, 9:00 AM UTC\n\n`██░░░░░░░░░░░░░░░░░░`\n\n"
         "---\n\n### This session\n\n| Cost | API time | Active |\n|:--|:--|:--|\n| $0.00 | 0s | 1s |")
def config(s):
    out = [{"id": "mode", "name": "Mode", "category": "mode", "type": "select", "currentValue": "default", "options": [{"value": "default", "name": "Default"}, {"value": "plan", "name": "Plan"}]},
           {"id": "model", "name": "Model", "description": "AI model to use", "category": "model", "type": "select", "currentValue": s["model"], "options": MODELS}]
    lv = LEVELS.get(s["model"], [])
    if lv:
        out.append({"id": "effort", "name": "Effort", "category": "thought_level", "type": "select", "currentValue": s["effort"], "options": [{"value": "default", "name": "Default"}] + [{"value": l, "name": l.title()} for l in lv]})
    return out
direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # loopback: never through a proxy
def mcp_post(server, msg):
    h = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
    for e in server.get("headers") or []:
        h[e["name"]] = e["value"]
    req = urllib.request.Request(server["url"], data=json.dumps(msg).encode(), headers=h, method="POST")
    try:
        with direct.open(req, timeout=600) as r:
            body = r.read()
            if "text/event-stream" in (r.headers.get("Content-Type") or ""):
                # a streamed answer (a tool call): "still working" lines, progress notes, then the answer – as a real
                # MCP client reads it; the progress notes seen are kept for the test to report
                msgs = [json.loads(l[5:].strip()) for l in body.decode().split("\n") if l.startswith("data:")]
                answer = [m for m in msgs if "id" in m]
                notes = [m for m in msgs if m.get("method") == "notifications/progress"]
                out = answer[-1] if answer else None
                if out is not None and notes:
                    out = dict(out)
                    out["_progress"] = len(notes)
                return r.status, out
            return r.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        return e.code, None
def mcp_run(pid, sid, line):
    try:
        parts = line.split(" ", 2)
        tool = parts[1] if len(parts) > 1 else "location"
        args = json.loads(parts[2]) if len(parts) > 2 else {}
        server = next((x for x in sessions[sid]["mcp"] if x.get("name") == "chronicle"), None)
        if not server:
            chunk(sid, "no chronicle MCP server")
        else:
            st, init = mcp_post(server, {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "fake", "version": "1"}}})
            st2, _ = mcp_post(server, {"jsonrpc": "2.0", "method": "notifications/initialized"})
            _, lst = mcp_post(server, {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
            names = [t["name"] for t in (lst or {}).get("result", {}).get("tools", [])]
            chunk(sid, "MCP " + init["result"]["serverInfo"]["name"] + " (init " + str(st) + ", notify " + str(st2) + "), tools: " + ",".join(names) + " | ")
            send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": {"sessionUpdate": "tool_call", "toolCallId": "m1", "title": "mcp__chronicle__" + tool, "kind": "other", "status": "in_progress"}}})
            _, res = mcp_post(server, {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": tool, "arguments": args}})
            r = (res or {}).get("result") or {}
            text = " ".join(c.get("text", "") for c in r.get("content", []) if c.get("type") == "text")
            imgs = sum(1 for c in r.get("content", []) if c.get("type") == "image")
            send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": {"sessionUpdate": "tool_call_update", "toolCallId": "m1", "status": "failed" if r.get("isError") else "completed"}}})
            chunk(sid, tool + (" ERROR" if r.get("isError") or (res or {}).get("error") else "") + " -> " + (text or json.dumps((res or {}).get("error")))[:300] + (" [images: %d]" % imgs if imgs else ""))
    except Exception as e:
        chunk(sid, "MCP failed: " + repr(e))
    send({"jsonrpc": "2.0", "id": pid, "result": {"stopReason": "end_turn"}})
CURSORS = False
BG_N = 0
ASYNC = False  # the client declared claude-agent-acp's asyncTasks (decision 284)
def upd(sid, u): send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": u}})
def bg_task(pid, sid, last):
    # as Claude Code with Bash run_in_background: the command's result says so, the turn ends, the command runs on;
    # when it ends Claude Code takes a turn by itself (no prompt) – reported as async tasks to a client that asked
    old = last == "bg-task-old"
    tell = ASYNC and not old
    global BG_N
    BG_N += 1
    tid = "bx%d" % (6 + BG_N)
    out = "/tmp/tasks/" + tid + ".output"
    upd(sid, {"sessionUpdate": "tool_call", "toolCallId": "t-bg" + tid, "title": "python3 search.py", "kind": "execute", "status": "in_progress"})
    upd(sid, {"sessionUpdate": "tool_call_update", "toolCallId": "t-bg" + tid, "status": "completed", "content": [{"type": "content", "content": {"type": "text", "text": "Command running in background with ID: " + tid + ". Output is being written to: " + out}}]})
    if tell:
        upd(sid, {"sessionUpdate": "async_task_spawned", "asyncTaskId": tid, "name": "Background task", "taskType": "shell", "description": "python3 search.py", "showInTranscript": True, "canStop": True, "toolCallId": "t-bg" + tid, "outputFilePath": out})
    chunk(sid, "The search runs in the background.")
    send({"jsonrpc": "2.0", "id": pid, "result": {"stopReason": "end_turn"}})
    if last == "bg-task-long":
        return  # ends only when it is stopped
    time.sleep(4)
    if tell:
        upd(sid, {"sessionUpdate": "async_task_state_update", "asyncTaskId": tid, "state": "completed", "summary": "Background command completed (exit code 0)"})
        upd(sid, {"sessionUpdate": "async_task_spawned", "asyncTaskId": "autonomous-turn-1", "name": "Claude is working", "taskType": "turn", "description": "Background command \"python3 search.py\" completed (exit code 0)", "showInTranscript": False, "canStop": True})
    for w in ["The search ", "finished: ", "269 songs matched."]:
        chunk(sid, w)
        time.sleep(0.2)
    upd(sid, {"sessionUpdate": "usage_update", "used": 40000, "size": 1000000})
    if tell:
        upd(sid, {"sessionUpdate": "async_task_state_update", "asyncTaskId": "autonomous-turn-1", "state": "completed"})
def end_cursor(sid):
    # as claude-agent-acp 0.118 (decision 534): before the turn's response, the cursor at the end of the conversation
    # ("after:<entry>"), which session/fork copies all of – sent also when the turn got no cursor before its prompt
    if not CURSORS: return
    n = len(sessions.get(sid, {}).get("hist", []))
    if n: upd(sid, {"sessionUpdate": "cursor_update", "cursorId": "after:" + sid + "-" + str(n), "anchor": {"type": "agent_message", "messageId": "m", "position": "after"}, "capabilities": {"fork": {}}})
def chunk(sid, text): send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": text}}}})
for line in sys.stdin:
    m = json.loads(line)
    if m.get("method") == "initialize":
        # like claude-agent-acp (decision 253): cursors for a client that declares session.cursors, and session/fork
        CURSORS = ((m.get("params") or {}).get("clientCapabilities") or {}).get("session", {}).get("cursors") is not None
        ASYNC = "asyncTasks" in ((((m.get("params") or {}).get("clientCapabilities") or {}).get("_meta") or {}).get("jetbrains", {}).get("air", {}).get("capabilities") or [])
        caps = {"close": {}, "systemPrompt": {"mode": {"override": {}}}, "fork": {}}
        if STORE:
            caps["resume"] = {}
        # with a store it can also load a session, as claude-agent-acp: its history comes back as updates first
        send({"jsonrpc": "2.0", "id": m["id"], "result": {"protocolVersion": 1, "agentCapabilities": {"loadSession": bool(STORE), "sessionCapabilities": caps}, "authMethods": []}})
    elif m.get("method") == "session/load":
        sid = m["params"]["sessionId"]
        old = stored().get(sid)
        opened("load")
        if not old or os.path.exists(STORE + ".noload"):  # (.noload: a test wants every load to fail)
            send({"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32603, "message": "Session not found"}})
            continue
        hist = sessions.get(sid, {}).get("hist") or old.get("hist") or []
        # as claude-agent-acp 0.120: the replay is something shown – with each message's cursor and the one at the end – so
        # the next prompt gets a cursor before it, as it does not after a resume (decision 705)
        sessions[sid] = {**old, "sets": [], "mcp": m["params"].get("mcpServers") or [], "meta": m["params"].get("_meta") or {}, "loaded": True, "hist": hist, "unanchored": not hist}
        for h in hist:
            upd(sid, {"sessionUpdate": "user_message_chunk", "content": {"type": "text", "text": h.get("text", "")}})
            if h.get("cursor") and CURSORS: upd(sid, {"sessionUpdate": "cursor_update", "cursorId": h["cursor"], "anchor": {"type": "user_message", "messageId": "m", "position": "before"}, "capabilities": {"fork": {}}})
        end_cursor(sid)
        send({"jsonrpc": "2.0", "id": m["id"], "result": {"configOptions": config(sessions[sid])}})
    elif m.get("method") == "session/resume":
        sid = m["params"]["sessionId"]
        opened("resume")
        old = stored().get(sid)
        if not old:
            send({"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32603, "message": "Session not found"}})
            continue
        sessions[sid] = {**old, "sets": [], "mcp": m["params"].get("mcpServers") or [], "meta": m["params"].get("_meta") or {}, "resumed": True, "unanchored": True}
        send({"jsonrpc": "2.0", "id": m["id"], "result": {"configOptions": config(sessions[sid])}})
    elif m.get("method") == "session/new":
        sid = new_id()
        sp = (m["params"].get("systemPrompt") or {})
        sessions[sid] = {"model": "default", "effort": "default", "sets": [], "sp": "".join(b.get("text", "") for b in sp.get("content", [])), "spmode": sp.get("mode", ""), "mcp": m["params"].get("mcpServers") or [], "meta": m["params"].get("_meta") or {}, "cwd": m["params"].get("cwd", "")}
        store(sid, sessions[sid])
        send({"jsonrpc": "2.0", "id": m["id"], "result": {"sessionId": sid, "configOptions": config(sessions[sid])}})
        # like claude-agent-acp after a session is set up: its slash commands
        send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": {"sessionUpdate": "available_commands_update", "availableCommands": [{"name": "compact", "description": "Clear conversation history but keep a summary in context", "input": {"hint": "<optional custom summarization instructions>"}}, {"name": "review", "description": "Review a pull request"}, {"name": "add-dir", "description": "Add a new working directory", "input": {"hint": "<path>"}}]}}})
    elif m.get("method") == "session/fork":
        src = sessions.get(m["params"]["sessionId"]) or stored().get(m["params"]["sessionId"])  # (from its stored history, as the adapter: also one that is not open)
        hist = (src or {}).get("hist", [])
        # without a cursorId: the whole session (decision 389), as claude-agent-acp
        cid = m["params"].get("cursorId")
        at = len(hist) if "cursorId" not in m["params"] else int(cid.rsplit("-", 1)[1]) if str(cid).startswith("after:") and cid.split(":", 1)[1].rsplit("-", 1)[0] == m["params"]["sessionId"] else next((i for i, h in enumerate(hist) if h["cursor"] == cid), None)
        if src is None or at is None:
            send({"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32602, "message": "no such cursor"}})
            continue
        sid = new_id()
        sessions[sid] = {**src, "sets": [], "hist": hist[:at], "forkedFrom": m["params"]["sessionId"], "mcp": m["params"].get("mcpServers") or src.get("mcp", []), "closed": False, "unanchored": True}
        if m["params"].get("systemPrompt"):  # a copy starts with the prompt it is handed (decision 556)
            sessions[sid]["sp"] = "".join(b.get("text", "") for b in m["params"]["systemPrompt"].get("content", []))
        store(sid, sessions[sid])
        send({"jsonrpc": "2.0", "id": m["id"], "result": {"sessionId": sid, "configOptions": config(sessions[sid])}})
    elif m.get("method") == "session/set_config_option":
        p = m["params"]; s = sessions[p["sessionId"]]
        if p["configId"] == "model" and p["value"].endswith("-gone"):  # a model Claude Code does not have: refused as its adapter does (decision 736)
            send({"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32602, "message": f"Invalid params: Invalid value for config option model: {p['value']}. Model '{p['value']}' not found"}})
            continue
        s["model" if p["configId"] == "model" else "effort"] = p["value"]
        if p["configId"] == "model" and s["effort"] not in ["default"] + LEVELS.get(s["model"], []): s["effort"] = "default"
        s["sets"].append(p["configId"] + "=" + p["value"])
        send({"jsonrpc": "2.0", "id": m["id"], "result": {"configOptions": config(s)}})
    elif m.get("method") == "session/close":
        sessions.get(m["params"]["sessionId"], {})["closed"] = True
        send({"jsonrpc": "2.0", "id": m["id"], "result": {}})
    elif m.get("method") == "session/prompt":
        text = "".join(b.get("text", "") for b in m["params"]["prompt"])
        sid = m["params"]["sessionId"]
        # the time line the app puts first (decision 289): kept for "what-time", then set aside like Claude Code reads past it
        sent_at = ""
        raw = text  # as Claude Code gets it: a slash command only when the message starts with it (decision 403)
        if text.startswith("[Sent ") and "]\n" in text:
            sent_at, text = text.split("\n", 1)
        if text.endswith("what-time"):
            chunk(sid, "TIME " + (sent_at or "none"))
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if sessions.get(sid, {}).get("closed"):  # as claude-agent-acp: a closed session is gone
            send({"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32603, "message": "Session not found"}})
            continue
        # the history of the session, and the cursor before this prompt (none before the first one, as Claude Code)
        s0 = sessions.setdefault(sid, {})
        h = s0.setdefault("hist", [])
        cur = "cur-" + sid + "-" + str(len(h)) if h else None
        # as claude-agent-acp: a cursor lies after the last thing the client was shown – a forked or resumed session has
        # shown nothing yet, so its first prompt gets none
        anchored = not s0.get("unanchored")
        s0["unanchored"] = False
        h.append({"cursor": cur, "text": text})
        if STORE and s0.get("model"): store(sid, s0)
        if cur and CURSORS and anchored:
            send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": {"sessionUpdate": "cursor_update", "cursorId": cur, "anchor": {"type": "agent_message", "messageId": "m", "position": "after"}, "capabilities": {"fork": {}}}}})
        if text.endswith("who are you?"):
            s = sessions[sid]
            chunk(sid, "SP(" + s["spmode"] + "): " + (s["sp"][:90] or "none"))
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        last = text.split("\n")[-1]
        # as claude-agent-acp: Claude Code crashed (decision 184 – not a sign-out), or Claude Code said "run /login"
        if last == "crash me":
            send({"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32000, "message": "Claude Agent process died: Claude Code process terminated by signal SIGBUS."}})
            continue
        if last.startswith("limit-me "):
            # the plan's limit is used up (decision 608): refused once per text, with the adapter's code and reset time
            if last not in limited:
                limited.add(last)
                at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + int(last.split(" ")[1])))
                send({"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32003, "message": "You've hit your session limit", "data": {"errorKind": "rate_limit", "resetsAt": at}}})
                continue
            chunk(sid, "LIMIT-OVER, asked " + str(sum(1 for x in s0["hist"] if x["text"].endswith(last))) + "x here")
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if last == "signed out":
            send({"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32000, "message": "Invalid API key · Please run /login"}})
            continue
        if "has not written for" in text:
            # the chat writes first (decision 392), in its own session
            chunk(sid, "WROTE-FIRST in " + sid)
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if last.startswith("[It is ") and "'s turn: write only " in last:
            # a group chat on one session (decision 622): the reply names whose turn it was – with the name in front, as models do
            name = last[7:].split("'s turn")[0]
            if "slow-turn" in text: time.sleep(2)
            if "long-turn" in text: time.sleep(9)
            if "show-all" in text: sessions[sid]["showAll"] = True
            if "show-prompt" in text or sessions[sid].get("showAll"):
                chunk(sid, "SESSION<<" + sessions[sid]["sp"] + ">>MESSAGE<<" + text + ">>")
            else:
                s = sessions[sid]
                chunk(sid, name + ": TURN of " + name + " in " + sid + " | turns here: " + str(len(s["hist"])) + (" | forked from " + s["forkedFrom"] if s.get("forkedFrom") else "") + (" | nothing new" if "wrote nothing new" in text else ""))
            end_cursor(sid)
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if any(l.startswith("[Continue ") for l in text.split("\n")):  # (a roleplay's reply instructions may follow it)
            # Continue on the last reply (decision 396): its words go on in the same session
            chunk(sid, "CONTINUED in " + sid)
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if "[The user sent nothing – carry on." in text:
            # a "carry on" with nothing typed, sent into the chat's own session (decision 287)
            chunk(sid, "CARRY-ON in " + sid + (" with guidance" if "[For this reply only" in text else "") + " | prompt lines: " + str(text.count("\n") + 1))
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if last.startswith("bg-task"):
            threading.Thread(target=bg_task, args=(m["id"], sid, last), daemon=True).start()
            continue
        if last.startswith("mcp "):
            threading.Thread(target=mcp_run, args=(m["id"], sid, last), daemon=True).start()
            continue
        # (the roleplay's reply instructions may follow the user's words – decision 305)
        if last.endswith("show-prompt") or "show-prompt\n\n[How to write your reply" in text:
            # decision 238: what a roleplay sends – the session's system prompt and the whole message
            s = sessions[sid]
            chunk(sid, "EFFORT<<" + s["effort"] + ">>SENT<<" + (sent_at or "none") + ">>SESSION<<" + s["sp"] + ">>MESSAGE<<" + text + ">>")  # SENT: decision 552
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if last == "mcp-info" or "mcp-info" in text.split("\n"):  # (a roleplay's turn has its context after your words)
            s = sessions[sid]
            chunk(sid, "servers: " + ",".join(x.get("name", "") + ":" + x.get("type", "stdio") for x in s["mcp"]) + " | meta: " + json.dumps(s["meta"].get("claudeCode", {}).get("options", {})) + " | cwd: " + s["cwd"] + " | sp: " + s["sp"][-600:])
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if "background text job" in sessions[sid]["sp"]:
            # a job that never answers (decision 256: the ones after it must not wait on it for good)
            if "HANG" in text:
                continue
            # Chronicle's background jobs on Claude Code (decision 169): show what the job got
            s = sessions[sid]
            if "RPTESTLINE" in text:
                # test_roleplay_reply on Claude Code (decision 418): what a new roleplay session gets
                chunk(sid, "CC-RPTEST sp-roleplay=" + str("fiction roleplay" in s["sp"]) + " msg=" + str("RPTESTLINE" in text) + " phi=" + str("[How to write your reply" in text and "two paragraphs at most" in text) + " tools=" + json.dumps((s["meta"].get("claudeCode") or {}).get("options", {}).get("tools")))
                send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
                continue
            tools = (s["meta"].get("claudeCode") or {}).get("options", {}).get("tools")
            chunk(sid, "CC-JOB(model " + s["model"] + ", tools " + json.dumps(tools) + "): " + text.replace("\n", " ")[:80] + " [cwd " + s["cwd"] + "]")  # cwd: decision 553
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if text.split("\n")[-1].startswith("[Message from the Chronicle app, not from the user] Your ask_model job"):
            # Chronicle woke it: an ask_model job it started in the background is over (decision 179)
            chunk(sid, "PING " + text.split("\n")[-1])
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if raw.startswith("/") and raw != "/usage":
            # one of its slash commands: say which one it got, as it got it
            chunk(sid, "CMD " + text.split("\n")[-1])
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if raw == "/usage":
            # FAKE_ACP_USAGE=plain: the adapter's structured read failed, so it passes on Claude Code's own text (decision 481)
            mode = os.environ.get("FAKE_ACP_USAGE")
            ans = USAGE_PLAIN if mode == "plain" else "Usage is shown at claude.ai.\nAccount: alex@example.com\n" if mode == "junk" else USAGE
            for i in range(0, len(ans), 90): chunk(sid, ans[i:i + 90])
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        if text.split("\n")[-1].startswith("echo "):
            s = sessions[sid]
            if text.split("\n")[-1].startswith("echo fallback"):
                # as claude-agent-acp on Claude Code's model_refusal_fallback (decision 536): the notice as a transcript
                # line (the app takes no notices), and the session's model moved to the fallback for good
                chunk(sid, "\n\n> **Model fallback:** Opus 4.8 declined this request; retried with sonnet. The session will continue on sonnet.\n\n")
                s["model"] = "sonnet"
                upd(sid, {"sessionUpdate": "config_option_update", "configOptions": config(s)})
            chunk(sid, "Echo from " + sid + " (model " + s["model"] + ", effort " + s["effort"] + ", set: " + (",".join(s["sets"]) or "nothing") + "): ")
            chunk(sid, text.split("\n")[0] + " | prompt lines: " + str(text.count("\n") + 1) + ((" | forked from " + s["forkedFrom"] + " with " + str(len(s["hist"]) - 1) + " earlier turns") if s.get("forkedFrom") else ""))
            # like Claude Code after each turn: its own context in use and its window
            send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": {"sessionUpdate": "usage_update", "used": 31500, "size": 1000000}}})
            end_cursor(sid)
            send({"jsonrpc": "2.0", "id": m["id"], "result": {"stopReason": "end_turn"}})
            continue
        for w in ["I ", "will ", "edit ", "it. "]:
            chunk(sid, w)
        send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": {"sessionUpdate": "tool_call", "toolCallId": "t1", "title": "Edit main.py", "kind": "edit", "status": "pending"}}})
        send({"jsonrpc": "2.0", "id": 900, "method": "session/request_permission", "params": {"sessionId": sid, "toolCall": {"toolCallId": "t1", "title": "Edit main.py"}, "options": [{"optionId": "allow", "name": "Allow", "kind": "allow_once"}, {"optionId": "reject", "name": "Reject", "kind": "reject_once"}]}})
        pending[900] = (m["id"], sid, text)
    elif m.get("method") == "_session/async_task/stop":
        p = m["params"]
        upd(p["sessionId"], {"sessionUpdate": "async_task_state_update", "asyncTaskId": p["asyncTaskId"], "state": "stopped"})
        send({"jsonrpc": "2.0", "id": m["id"], "result": {}})
    elif m.get("method") == "session/cancel":
        # Stop (decision 167): a turn waiting on its permission question ends as cancelled
        sid = m["params"]["sessionId"]
        for k, (pid, psid, text) in list(pending.items()):
            if psid == sid:
                pending.pop(k)
                send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": {"sessionUpdate": "tool_call_update", "toolCallId": "t1", "status": "failed"}}})
                send({"jsonrpc": "2.0", "id": pid, "result": {"stopReason": "cancelled"}})
    elif m.get("id") in pending and "result" in m:
        pid, sid, text = pending.pop(m["id"])
        chose = m["result"].get("outcome", {}).get("optionId", "cancelled")
        send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": {"sessionUpdate": "tool_call_update", "toolCallId": "t1", "status": "completed" if chose == "allow" else "failed"}}})
        chunk(sid, "Done (" + chose + ") for: " + text)
        send({"jsonrpc": "2.0", "id": pid, "result": {"stopReason": "end_turn"}})
