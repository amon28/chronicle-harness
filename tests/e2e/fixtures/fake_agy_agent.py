# A stand-in for `agy acp` (decision 595), shaped like the real 1.6.2: its initialize answer (session/fork, but no
# points to fork at), a model and a thought_level option without a "default" level, and questions with Allow / Deny.
# "ask {toolCall}" asks for permission; "picture" makes one where its image tool saves; "stuck" waits for Stop.
import json, os, sys
HOME = os.environ["FAKE_AGY_HOME"]
MODELS = [{"value": "gemini-4-neon", "name": "Gemini Neon"}, {"value": "claude-opus", "name": "Claude Opus (Thinking)"}, {"value": "orchestrator", "name": "Orchestrator"}]
LEVELS = {"gemini-4-neon": ["low", "medium", "high", "xhigh"], "claude-opus": ["high", "max"]}
sessions, waiting = {}, {}
STORE = HOME + "/fake-sessions.json"  # like the real one, a session is still there after a restart
def send(o): print(json.dumps(o), flush=True)
def upd(sid, u): send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": u}})
def chunk(sid, t): upd(sid, {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": t}})
def ok(i, r): send({"jsonrpc": "2.0", "id": i, "result": r})
def config(s):
    out = [{"id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": s["model"], "options": MODELS}]
    if s["model"] in LEVELS:
        out.append({"id": "thought_level", "name": "Thinking", "category": "thought_level", "type": "select", "currentValue": s["effort"], "options": [{"value": l, "name": l.title()} for l in LEVELS[s["model"]]]})
    return out
for line in sys.stdin:
    m = json.loads(line)
    how, p, i = m.get("method"), m.get("params") or {}, m.get("id")
    sid = p.get("sessionId")
    if how == "initialize":
        ok(i, {"protocolVersion": 1, "agentCapabilities": {"loadSession": True, "sessionCapabilities": {"resume": {}, "close": {}, "load": {}, "list": {}, "fork": {}}, "_meta": {"antigravity": {"systemPrompt": {"append": True}}}}, "agentInfo": {"name": "Antigravity ACP Server", "version": "1.6.2"}})
    elif how == "session/new":
        sid = "g" + str(len(sessions) + 1)
        sessions[sid] = {"model": "gemini-4-neon", "effort": "medium", "hist": [], "cwd": p.get("cwd", "")}
        ok(i, {"sessionId": sid, "configOptions": config(sessions[sid])})
        upd(sid, {"sessionUpdate": "available_commands_update", "availableCommands": [{"name": "usage", "description": "Tokens and quota"}, {"name": "meeting-notes", "description": "Notes from a meeting"}]})
    elif how == "session/set_config_option":
        s = sessions[sid]
        s["model" if p["configId"] == "model" else "effort"] = p["value"]
        if p["configId"] == "model" and s["effort"] not in LEVELS.get(s["model"], []): s["effort"] = (LEVELS.get(s["model"]) or ["none"])[0]
        ok(i, {"configOptions": config(s)})
    elif how in ("session/resume", "session/load"):
        if sid not in sessions and os.path.exists(STORE):
            with open(STORE) as f: old = json.load(f)
            if sid in old: sessions[sid] = old[sid]
        if sid in sessions: ok(i, {"configOptions": config(sessions[sid])})
        else: send({"jsonrpc": "2.0", "id": i, "error": {"code": -32000, "message": "no such session"}})
    elif how == "session/close": ok(i, {})
    elif how == "session/cancel":
        if sid in waiting: ok(waiting.pop(sid), {"stopReason": "cancelled"})
    elif how == "session/prompt":
        s = sessions[sid]
        text = "".join(b.get("text", "") for b in p["prompt"])
        s["hist"].append(text)
        with open(STORE, "w") as f: json.dump(sessions, f)
        last = text.split("\n")[-1]
        if last == "stuck": waiting[sid] = i; continue
        if last.startswith("ask "):
            call = json.loads(last[4:])
            waiting["ask"] = (i, sid)
            send({"jsonrpc": "2.0", "id": 900, "method": "session/request_permission", "params": {"sessionId": sid, "toolCall": {"toolCallId": "t1", **call}, "options": [{"optionId": "y", "name": "Allow", "kind": "allow_once"}, {"optionId": "n", "name": "Deny", "kind": "reject_once"}]}})
            continue
        if last.startswith("picture"):
            d = HOME + "/.gemini/antigravity-cli/brain/" + sid
            os.makedirs(d, exist_ok=True)
            f = d + "/red_square_1794076659445.png"
            with open(f, "wb") as o: o.write(bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc0000003010100c9fe92ef0000000049454e44ae426082"))
            upd(sid, {"sessionUpdate": "tool_call", "toolCallId": "p1", "title": "generate_image", "kind": "execute", "status": "in_progress"})
            upd(sid, {"sessionUpdate": "tool_call_update", "toolCallId": "p1", "status": "completed", "content": [{"type": "content", "content": {"type": "text", "text": "Generated image is saved at " + f + "."}}]})
            chunk(sid, "Here it is: ![red](file://" + f + ")")
            if last.endswith("stuck"): waiting[sid] = i; continue
        else: chunk(sid, "%s turn %d (%s, %s): %s" % (sid, len(s["hist"]), s["model"], s["effort"], text.replace("\n", " / ")))
        ok(i, {"stopReason": "end_turn"})
    elif i == 900 and "result" in m:
        j, sid = waiting.pop("ask")
        chunk(sid, "answer: " + str(m["result"]["outcome"].get("optionId", "cancelled")))
        ok(j, {"stopReason": "end_turn"})
