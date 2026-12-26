#!/usr/bin/env python3
"""Builds the blind judging page from saved replies.

    python3 evaluation/make_page.py --round 1 gemma-4-26b gemma-4-12b nile-chat-12b

Voice samples in voice/out/*.mp3 with an entry in voice/lines.json are added.
Writes evaluation/judge/index.html (and audio/ beside it).
"""
import argparse, json, random, shutil
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
ABOUT = json.loads((HERE / "models.json").read_text())


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--round", required=True)
    p.add_argument("models", nargs="+")
    a = p.parse_args()
    results = {m: json.loads((HERE / f"results/{m}.json").read_text())["situations"] for m in a.models}

    situations = []
    for s in json.loads((HERE / "situations.json").read_text()):
        answers = [{"k": m, "r": [t["reply"] for t in r[s["id"]]]} for m, r in results.items()]
        random.Random(f"{a.round}-{s['id']}").shuffle(answers)      # a different order every time, the same on every build
        situations.append({"id": s["id"], "title": s["title_ar"], "truth": s["truth_ar"], "turns": s["turns"], "answers": answers})

    out = HERE / "judge"
    shutil.rmtree(out / "audio", ignore_errors=True)
    voices = []
    for line in json.loads((ROOT / "voice/lines.json").read_text()):
        mp3 = ROOT / f"voice/out/{line['id']}.mp3"
        if mp3.exists():
            (out / "audio").mkdir(parents=True, exist_ok=True)
            shutil.copy(mp3, out / "audio" / mp3.name)
            voices.append(line)

    data = {"round": a.round, "situations": situations, "voices": voices,
            "models": [{"k": m, **ABOUT[m]} for m in a.models]}
    out.mkdir(exist_ok=True)
    page = (HERE / "judge.template.html").read_text().replace("/*DATA*/", json.dumps(data, ensure_ascii=False).replace("<", "\\u003c"))
    (out / "index.html").write_text(page)
    print(f"{out / 'index.html'}: {len(situations)} situations, {len(a.models)} models, {len(voices)} voice samples")


if __name__ == "__main__":
    main()
