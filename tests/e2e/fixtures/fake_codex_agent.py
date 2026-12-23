# A stand-in for codex-acp 2.17 (decision 601), shaped like the real one: systemPrompt on session/new and session/fork,
# points before and after each turn to fork at, model + reasoning_effort options, its usage over quota/status, a command's
# output beside its content (_meta), and a question about an MCP tool that carries only the call's id.
#   "ask {toolCall}" asks for permission · "tool {rawInput}" asks for an MCP tool · "run" runs a command that fails
import json, sys, time
MODELS = [{"value": "gpt-neo", "name": "GPT Neo"}, {"value": "gpt-mini", "name": "GPT Mini"}]
LEVELS = [{"value": l, "name": l.title()} for l in ("low", "medium", "high")]
sessions, waiting = {}, {}
calls = {"new": 0, "fork": 0}
def send(o): print(json.dumps(o), flush=True)
def upd(sid, u): send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": u}})
def chunk(sid, t): upd(sid, {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": t}})
def ok(i, r): send({"jsonrpc": "2.0", "id": i, "result": r})
def config(s):
    return [{"id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": s["model"], "options": MODELS},
            {"id": "reasoning_effort", "name": "Reasoning effort", "category": "thought_level", "type": "select", "currentValue": s["effort"], "options": LEVELS}]
def ask(i, sid, call):
    waiting[900] = (i, sid)
    send({"jsonrpc": "2.0", "id": 900, "method": "session/request_permission", "params": {"sessionId": sid, "toolCall": call, "options": [
        {"optionId": "y", "name": "Yes, proceed", "kind": "allow_once"}, {"optionId": "a", "name": "Yes, and don't ask again", "kind": "allow_always"}, {"optionId": "n", "name": "No, and tell Codex what to do differently", "kind": "reject_once"}]}})
def persona(p): return "".join(b.get("text", "") for b in (p.get("systemPrompt") or {}).get("content", []))
for line in sys.stdin:
    m = json.loads(line)
    how, p, i = m.get("method"), m.get("params") or {}, m.get("id")
    sid = p.get("sessionId")
    if how == "initialize":
        ok(i, {"protocolVersion": 1, "agentCapabilities": {"loadSession": True, "mcpCapabilities": {"http": True}, "sessionCapabilities": {"resume": {}, "close": {}, "list": {}, "fork": {"cursors": {}}, "systemPrompt": {}}, "quota": {}}})
    elif how in ("session/new", "session/fork"):
        calls[how[8:]] += 1
        s = {"model": "gpt-neo", "effort": "medium", "turns": [], "meta": p.get("_meta")}
        if how == "session/fork":
            s["turns"] = list(sessions[sid]["turns"])
            c = str(p.get("cursorId") or "")
            if c.startswith("before:"): s["turns"] = s["turns"][:int(c.split("-")[1])]
            if c.startswith("after:"): s["turns"] = s["turns"][:int(c.split("-")[1]) + 1]
        s["persona"] = persona(p)
        sid = "x%d" % (len(sessions) + 1)
        sessions[sid] = s
        ok(i, {"sessionId": sid, "configOptions": config(s)})
        upd(sid, {"sessionUpdate": "available_commands_update", "availableCommands": [{"name": n, "description": d} for n, d in (("review-branch", "Review against a branch"), ("goal", "Set a goal"), ("logout", "Sign out"), ("$meeting-notes", "Notes from a meeting"))]})
    elif how == "session/set_config_option":
        sessions[sid]["model" if p["configId"] == "model" else "effort"] = p["value"]
        ok(i, {"configOptions": config(sessions[sid])})
    elif how in ("session/resume", "session/load"):
        if sid in sessions: ok(i, {"configOptions": config(sessions[sid])})
        else: send({"jsonrpc": "2.0", "id": i, "error": {"code": -32002, "message": "no such session"}})
    elif how == "quota/status":
        ok(i, {"pools": [{"poolId": "codex", "meters": [{"meterId": "primary", "usedPercent": 41, "window": "PT5H", "label": "5h limit", "resetsAt": "2099-01-01T00:00:00Z"}, {"meterId": "secondary", "usedPercent": 12.5, "window": "P7D", "label": "Weekly limit", "resetsAt": "2099-01-05T00:00:00Z"}, {"meterId": "third", "usedPercent": 1, "window": "P30D", "label": "30d limit", "resetsAt": "2099-01-30T00:00:00Z"}]}]})
    elif how == "session/close": ok(i, {})
    elif how == "session/prompt":
        s = sessions[sid]
        text = "".join(b.get("text", "") for b in p["prompt"])
        n = len(s["turns"])
        upd(sid, {"sessionUpdate": "cursor_update", "cursorId": "before:t-%d" % n, "capabilities": {"fork": {}}})
        last = text.split("\n")[-1]
        s["turns"].append(last)
        if last.startswith("ask "): ask(i, sid, {"toolCallId": "c1", **json.loads(last[4:])}); continue
        if last.startswith("tool "):
            upd(sid, {"sessionUpdate": "tool_call", "toolCallId": "m1", "title": "a tool", "kind": "other", "status": "pending", "rawInput": json.loads(last[5:]), "_meta": {"is_mcp_tool_call": True}})
            ask(i, sid, {"toolCallId": "m1"}); continue
        if last == "run":
            upd(sid, {"sessionUpdate": "tool_call", "toolCallId": "r1", "title": "make test", "kind": "execute", "status": "in_progress", "content": [{"type": "terminal", "terminalId": "r1"}]})
            for part in ("first line\n", "second line\n"):
                upd(sid, {"sessionUpdate": "tool_call_update", "toolCallId": "r1", "_meta": {"terminal_output_delta": {"terminal_id": "r1", "data": part}}})
            upd(sid, {"sessionUpdate": "tool_call_update", "toolCallId": "r1", "status": "failed", "_meta": {"terminal_exit": {"terminal_id": "r1", "exit_code": 2}}})
        chunk(sid, "%s (%s, %s) new=%d fork=%d persona=%d turns=[%s]" % (sid, s["model"], s["effort"], calls["new"], calls["fork"], s["persona"].count("Nova"), " | ".join(s["turns"])))
        upd(sid, {"sessionUpdate": "cursor_update", "cursorId": "after:t-%d" % n, "capabilities": {"fork": {}}})
        ok(i, {"stopReason": "end_turn"})
        if last == "deadmcp":  # as codex-acp's McpStartupReporter does, well after the turn
            time.sleep(3)
            upd(sid, {"sessionUpdate": "tool_call", "toolCallId": "mcp_startup.comfy%20ui.1b4e28ba-2fa1-11d2-883f-0016d3cca427", "kind": "other", "title": "mcp__comfy ui__startup", "status": "failed", "content": [{"type": "content", "content": {"type": "text", "text": "[codex-acp forwarded startup error] MCP server `comfy ui` failed to start: MCP client for `comfy ui` timed out after 30 seconds."}}]})
    elif i == 900 and "result" in m:
        j, sid = waiting.pop(900)
        chunk(sid, "answer: " + str(m["result"]["outcome"].get("optionId", "cancelled")))
        upd(sid, {"sessionUpdate": "cursor_update", "cursorId": "after:t-%d" % (len(sessions[sid]["turns"]) - 1), "capabilities": {"fork": {}}})
        ok(j, {"stopReason": "end_turn"})
