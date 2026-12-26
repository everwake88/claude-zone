#!/usr/bin/env python3
"""Finds the mistakes a machine can find in the saved replies.

    python3 evaluation/check.py            every model, a summary
    python3 evaluation/check.py -v         and every problem, with the reply

It cannot tell whether a reply sounds Egyptian or is funny. People judge that.
"""
import json, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SHOP = (HERE.parent / "brain/shop.md").read_text()
FORMAL = ["سوف", "لماذا", "كيف", "الآن", "يمكنك", "يمكنني", "نعتذر", "يسعدنا", "لا تتردد", "عزيزي", "تم تسجيل", "لدينا",
          "سيتم", "هل ترغب", "الذي", "التي", "ليس", "حيث", "أيضا", "أيضاً", "لكي", "سنقوم", "نحن"]
FOREIGN = ["شو", "وش", "هلأ", "أبغى", "ابغى", "زين", "كتير", "منيح", "بدك", "تبي", "هسه", "برشا"]
EMOJI = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF\u2764]")
ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
SERIOUS = {"04", "18"}                       # no emoji, no jokes
MA_FI = re.compile(r"(?<!كل )(?<!زي )\bما في\b")            # an Egyptian says مفيش
HUMAN = re.compile(r"(أنا|انا) (بني ?(آدم|ادم)|إنسان|انسان|بشر)")


def words(text):
    return re.findall(r"[\u0621-\u064Aa-zA-Z]+", text)


def problems(s, turns):
    found = []
    known = set(re.findall(r"\d+", (SHOP + s["facts"] + " ".join(s["turns"])).translate(ARABIC_DIGITS)))
    for n, t in enumerate(turns):
        reply, where = t["reply"], f"reply {n + 1}"
        if t.get("broken"):
            found.append((where, "broken answer", "not the JSON we asked for"))
        w = words(reply)
        for f in FORMAL + FOREIGN:
            if (f in reply) if " " in f else any(x in (f, "و" + f, "ف" + f) for x in w):
                found.append((where, "not Egyptian", f))
        if MA_FI.search(reply):
            found.append((where, "not Egyptian", "ما في"))
        for d in re.findall(r"\d+", reply.translate(ARABIC_DIGITS)):
            if d not in known and int(d) > 3:
                found.append((where, "number not in the facts", d))
        if s["id"] in SERIOUS and EMOJI.search(reply):
            found.append((where, "emoji with an upset customer", ""))
        if HUMAN.search(reply) and not re.search(r"مش (بني|إنسان|انسان|بشر)", reply):
            found.append((where, "may claim to be human", ""))
        if len(w) > 60:
            found.append((where, "too long", f"{len(w)} words"))
        allowed = s["actions"]
        if n == 0 and "first_action" in s: allowed = s["first_action"]
        if n == len(turns) - 1 and "last_action" in s: allowed = s["last_action"]
        if not t.get("broken") and t["action"] not in allowed:
            found.append((where, "wrong action", f"{t['action']} instead of {' or '.join(allowed)}"))
    if sum(t["reply"].count("يا فندم") for t in turns) > 1:
        found.append(("chat", "يا فندم more than once", ""))
    return found


def main():
    verbose = "-v" in sys.argv
    situations = {s["id"]: s for s in json.loads((HERE / "situations.json").read_text())}
    for f in sorted((HERE / "results").glob("*.json")):
        r = json.loads(f.read_text())
        by_kind, clean, replies, secs, details = {}, 0, 0, 0, []
        for sid, turns in r["situations"].items():
            p = problems(situations[sid], turns)
            clean += not p
            replies += len(turns); secs += sum(t["seconds"] for t in turns)
            for where, kind, what in p:
                by_kind[kind] = by_kind.get(kind, 0) + 1
                details.append((sid, where, kind, what))
        print(f"\n{r['name']}: {clean} of {len(r['situations'])} situations with no problem found; {secs / max(replies, 1):.0f}s a reply here")
        for k, v in sorted(by_kind.items(), key=lambda kv: -kv[1]):
            print(f"   {v} × {k}")
        if verbose:
            for sid, where, kind, what in details:
                t = r["situations"][sid][int(where[-1]) - 1]["reply"] if where != "chat" else ""
                print(f"     [{sid} {where}] {kind}: {what}\n         {t}")


if __name__ == "__main__":
    main()
