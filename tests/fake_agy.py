#!/usr/bin/env python3
"""冒充 agy，给测试用。参数和输出照官方 1.6.4 版的样子，回答按关键词给，不代表真实 AI 的质量。"""
import json
import os
import sys
from pathlib import Path

args = sys.argv[1:]
FLAGS = ["agent", "disable-slash-commands", "input-format", "model", "output-format", "settings"]


def sort(c):
    t = c["comment"]
    if "空间" in t:
        return {"id": c["id"], "items": [{"quote": t, "q": "这个空间有多大", "intent": "B", "flags": [], "action": "answer", "persona": "content"}], "keywords": ["自由"], "guess": {"aim": "debate", "why": "接着上一句追问"}}
    if "有没有" in t:
        return {"id": c["id"], "items": [{"quote": t, "q": "人有没有自由", "intent": "B", "flags": [], "action": "answer", "persona": "content"}], "keywords": ["自由"], "guess": {"aim": "ask", "why": "直接提问"}}
    return {"id": c["id"], "items": [{"quote": t, "q": t, "intent": "X", "flags": ["unsure"], "action": "human"}], "keywords": [], "guess": {"aim": "none", "why": ""}}


def answer(prompt):
    if "数据：\n" not in prompt:
        return {"ok": True}
    data = json.loads(prompt[prompt.rindex("数据：\n") + 4:])
    if isinstance(data, list):
        if '"clips"' in prompt:
            return {"clips": [{"first": data[0]["id"], "last": data[2]["id"], "title": "开头三句", "why": "能单独看懂", "risk": ""}, {"first": "没有", "last": "这句", "title": "编的"}]}
        return {"fixes": [{"id": data[0]["id"], "from": data[0]["text"][:2], "to": "改字", "why": "测试"}, {"id": data[0]["id"], "from": "不存在的字", "to": "x", "why": ""}]}
    if "sources" in data:
        return {"replies": [{"id": c["id"], "text": "有选择的余地，但不是无限的。你怎么看？", "cites": [], "items": [{"id": q["id"], "status": "answered"} for q in c["questions"]], "notes": []} for c in data["comments"]]}
    return {"comments": [sort(c) for c in data["comments"]]}


if "--version" in args:
    print("1.6.4")
elif "--help" in args:
    print("Usage of agy:\n" + "\n".join(f"  --{f}  x" for f in FLAGS), file=sys.stderr)
elif args[:1] == ["login"]:
    sys.exit(1 if os.environ.get("FAKE_AGY") == "logout" else 0)
elif args[:1] == ["models"]:
    print("gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\ngemini-4-hydrogen-high\tGemini 4 Hydrogen (High)")
elif args[:1] != ["conversations"]:
    deny = json.loads(Path(args[args.index("--settings") + 1]).read_text(encoding="utf-8"))["permissions"]["deny"]
    agent = Path(f".agents/agents/{args[args.index('--agent') + 1]}.md").read_text(encoding="utf-8")
    if "command(*)" not in deny or "tools: []" not in agent:
        sys.exit("没有禁用工具")
    text = answer(json.loads(sys.stdin.readline())["message"]["content"])
    print(json.dumps({"event": "result", "result": {"conversation_id": "c1", "status": "SUCCESS", "error": "", "response": json.dumps(text, ensure_ascii=False)}}), flush=True)
