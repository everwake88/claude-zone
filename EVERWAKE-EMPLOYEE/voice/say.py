#!/usr/bin/env python3
"""Reads Egyptian Arabic aloud with NAMAA's Egyptian voice (MIT licence, commercial use allowed).

    pip install chatterbox-tts "setuptools<81" soundfile
    python voice/say.py "حقك عليا يا أحمد" --out voice/out/hello.wav
    python voice/say.py --lines voice/lines.json --out voice/out
    python voice/say.py --lines voice/lines.json --out voice/out --like my_voice.wav

--like copies the sound and style of a clean recording of about 10 seconds. Only
your own voice, or someone who agreed in writing.

The first run downloads about 3.2 GB into voice/models. It uses an NVIDIA card
when there is one and the processor when there is not (slower).
"""
import argparse, json, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODELS = HERE / "models"


def load():
    import torch
    from huggingface_hub import hf_hub_download
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS
    # everything but the speaking part comes from Chatterbox; the speaking part is NAMAA's
    for repo, files in {"ResembleAI/chatterbox": ["ve.pt", "s3gen.pt", "grapheme_mtl_merged_expanded_v1.json", "conds.pt", "Cangjie5_TC.json"],
                        "NAMAA-Space/NAMAA-Egyptian-TTS": ["t3_mtl23ls_v2.safetensors"]}.items():
        for f in files:
            if not (MODELS / f).exists():
                hf_hub_download(repo, f, local_dir=MODELS)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    return ChatterboxMultilingualTTS.from_local(MODELS, device), device


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("text", nargs="?")
    p.add_argument("--lines", help='a JSON list of {"id": "...", "text": "..."}')
    p.add_argument("--out", required=True, help="a .wav file, or a folder with --lines")
    p.add_argument("--like", help="a recording to sound like")
    p.add_argument("--emotion", type=float, default=0.5, help="0.25 flat, 0.5 normal, 0.8 lively")
    p.add_argument("--pace", type=float, default=0.5, help="lower is slower and calmer")
    p.add_argument("--steady", type=float, default=0.8, help="lower means less variety and fewer slips, e.g. 0.5")
    p.add_argument("--takes", type=int, default=1, help="record every line several times (name-1.wav, name-2.wav...)")
    p.add_argument("--as-written", action="store_true", help="do not respell the words the way Cairo says them (spoken.py)")
    a = p.parse_args()
    if bool(a.text) == bool(a.lines):
        p.error("give one line of text, or --lines")

    import soundfile, torch
    from spoken import spoken
    voice, device = load()
    out = Path(a.out)
    jobs = [(out, a.text)] if a.text else [(out / f"{l['id']}.wav", l["text"]) for l in json.loads(Path(a.lines).read_text())]
    if a.takes > 1:
        jobs = [(f.with_stem(f"{f.stem}-{n}"), text, n) for f, text in jobs for n in range(1, a.takes + 1)]
    for file, text, *take in jobs:
        file.parent.mkdir(parents=True, exist_ok=True)
        torch.manual_seed(7 + sum(take))
        started = time.time()
        wav = voice.generate(text if a.as_written else spoken(text), language_id="ar", audio_prompt_path=a.like, 
                             exaggeration=a.emotion, cfg_weight=a.pace, temperature=a.steady)
        took, long = time.time() - started, wav.shape[-1] / voice.sr
        soundfile.write(file, wav.squeeze(0).cpu().numpy(), voice.sr)
        print(f"{file.name}: {long:.1f}s of speech in {took:.0f}s on {device} ({took / long:.1f}x)", flush=True)


if __name__ == "__main__":
    main()
