#!/usr/bin/env python3
"""Karim's ears: writes down Egyptian speech with QwenCleo-ASR (Apache-2.0, commercial use allowed).

    pip install qwen-asr
    python voice/listen.py some_recording.wav
    python voice/listen.py voice/out/*.wav --lines voice/lines.json    # compare with what should have been said

The first run downloads about 4 GB. On an NVIDIA card it needs roughly 4 GB of its memory.
"""
import argparse, json, re, time
from pathlib import Path


NUMBERS = {"تمنميه وخمسين": "850", "بخمسه وسبعين": "ب75", "اربع ": "4 "}       # how the recogniser writes the ones in lines.json


def plain(text):
    """Only the letters: spacing, vowel marks and spelling habits do not count."""
    text = re.sub(r"[\u064B-\u0652\u0640]", "", text)
    for a, b in (("[أإآ]", "ا"), ("ى", "ي"), ("ة", "ه")):
        text = re.sub(a, b, text)
    for written, digits in NUMBERS.items():
        text = text.replace(written, digits)
    return re.sub(r"[^\u0621-\u064Aa-z0-9]", "", text.lower())


def distance(a, b):
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        last, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            last, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, last + (x != y))
    return row[-1]


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("files", nargs="+")
    p.add_argument("--lines", help="the JSON list the voice read from")
    p.add_argument("--model", default="mohammedaly22/QwenCleo-ASR", help="or a folder it was downloaded to")
    a = p.parse_args()

    import torch
    from qwen_asr import Qwen3ASRModel
    ears = Qwen3ASRModel.from_pretrained(a.model, dtype=torch.bfloat16, device_map="cuda:0" if torch.cuda.is_available() else "cpu")
    meant = {l["id"]: l["text"] for l in json.loads(Path(a.lines).read_text())} if a.lines else {}
    total = []
    for f in map(Path, a.files):
        started = time.time()
        heard = ears.transcribe(audio=str(f), language="Arabic")[0].text
        print(f"\n{f.name} ({time.time() - started:.0f}s)\n  heard: {heard}")
        if f.stem.split("-")[0] in meant:
            said, got = plain(meant[f.stem.split("-")[0]]), plain(heard)
            wrong = distance(said, got) / len(said)
            total.append(wrong)
            print(f"  meant: {meant[f.stem.split("-")[0]]}\n  {wrong:.0%} of the letters differ")
    if total:
        print(f"\n{sum(total) / len(total):.0%} of the letters differ on average, over {len(total)} recordings")


if __name__ == "__main__":
    main()
