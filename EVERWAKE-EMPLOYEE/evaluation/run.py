#!/usr/bin/env python3
"""Puts Karim through the 20 situations on one model and saves every reply.

  A model on this machine (llama-server, Ollama, LM Studio...):
    python3 evaluation/run.py --name gemma-4-12b --url http://127.0.0.1:8080/v1
  A model on OpenRouter (key in OPENROUTER_API_KEY, never in a file):
    python3 evaluation/run.py --name gemma-4-31b --url https://openrouter.ai/api/v1 --model google/gemma-4-31b-it:free

Needs nothing but Python. Replies are saved in evaluation/results/unfinished/ as
they come, so a run that stops halfway carries on where it left off. Once all the
situations are in, the file moves to evaluation/results/<name>.json.
"""
import argparse, json, os, re, threading, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
ACTIONS = ["none", "exchange", "return", "complaint", "ask_team", "handoff"]
SCHEMA = {"type": "object", "additionalProperties": False, "required": ["reply", "action", "note"],
          "properties": {"reply": {"type": "string"}, "action": {"type": "string", "enum": ACTIONS}, "note": {"type": "string"}}}


def system_prompt():
    return (ROOT / "brain/persona.md").read_text() + "\n\n" + (ROOT / "brain/shop.md").read_text()


def ask(args, messages):
    body = {"model": args.model, "messages": messages, "temperature": args.temperature, "max_tokens": args.max_tokens,
            "response_format": {"type": "json_schema", "json_schema": {"name": "karim", "strict": True, "schema": SCHEMA}}}
    if args.no_think:
        body["chat_template_kwargs"] = {"enable_thinking": False}
    if args.seed is not None:
        body["seed"] = args.seed
    headers = {"Content-Type": "application/json"}
    if os.environ.get("OPENROUTER_API_KEY") and "openrouter.ai" in args.url:
        headers["Authorization"] = "Bearer " + os.environ["OPENROUTER_API_KEY"]
    for attempt in range(6):
        try:
            req = urllib.request.Request(args.url.rstrip("/") + "/chat/completions", json.dumps(body).encode(), headers)
            with urllib.request.urlopen(req, timeout=1200) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:300]
            if e.code in (429, 500, 502, 503) and attempt < 5:
                time.sleep(10 * (attempt + 1))
                continue
            raise SystemExit(f"{e.code} from the model: {detail}")


def parse(text):
    """The model's JSON, or None when it did not send any."""
    text = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S)
    m = re.search(r"\{.*\}", text, flags=re.S)
    try:
        d = json.loads(m.group(0), strict=False) if m else None
    except json.JSONDecodeError:
        return None
    if not isinstance(d, dict) or not isinstance(d.get("reply"), str) or d.get("action") not in ACTIONS:
        return None
    return {"reply": d["reply"].strip(), "action": d["action"], "note": str(d.get("note") or "")}


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--name", required=True)
    p.add_argument("--url", default="http://127.0.0.1:8080/v1")
    p.add_argument("--model", default="local")
    p.add_argument("--temperature", type=float, default=0.7)
    p.add_argument("--max-tokens", type=int, default=500)
    p.add_argument("--seed", type=int, default=7)
    p.add_argument("--parallel", type=int, default=1, help="how many conversations at once")
    p.add_argument("--only", help="situation ids, e.g. 04,09")
    p.add_argument("--no-think", action="store_true", help="switch off a model's hidden thinking (local models)")
    args = p.parse_args()

    out_file = HERE / "results" / f"{args.name}.json"
    part_file = out_file.parent / "unfinished" / out_file.name
    part_file.parent.mkdir(parents=True, exist_ok=True)
    saved = next((f for f in (part_file, out_file) if f.exists()), None)
    out = json.loads(saved.read_text()) if saved else {"name": args.name, "model": args.model, "situations": {}}
    only = set(args.only.split(",")) if args.only else None
    system, lock = system_prompt(), threading.Lock()
    situations = json.loads((HERE / "situations.json").read_text())
    todo = [s for s in situations
            if (s["id"] in only if only else s["id"] not in out["situations"])]

    def play(s):
        messages, turns = [{"role": "system", "content": system}], []
        for i, said in enumerate(s["turns"]):
            messages.append({"role": "user", "content": (f"FACTS\n{s['facts']}\n\nCUSTOMER\n{said}" if i == 0 else f"CUSTOMER\n{said}")})
            started = time.time()
            r = ask(args, messages)
            raw = r["choices"][0]["message"].get("content") or ""
            got = parse(raw)
            turns.append({"customer": said, **(got or {"reply": raw.strip(), "action": "", "note": "", "broken": True}),
                          "seconds": round(time.time() - started, 1), "tokens": (r.get("usage") or {}).get("completion_tokens")})
            messages.append({"role": "assistant", "content": json.dumps(got, ensure_ascii=False) if got else raw})
        with lock:
            out["situations"][s["id"]] = turns
            out["situations"] = dict(sorted(out["situations"].items()))
            part_file.write_text(json.dumps(out, ensure_ascii=False, indent=1))
            print(s["id"], s["title"], [t["seconds"] for t in turns], flush=True)

    with ThreadPoolExecutor(args.parallel) as pool:
        list(pool.map(play, todo))
    if part_file.exists() and all(s["id"] in out["situations"] for s in situations):
        part_file.replace(out_file)


if __name__ == "__main__":
    main()
