#!/usr/bin/env python3
"""The film's soundtrack, composed in code: an original warm, light track at 100 BPM
(C - G - Am - F, one chord a bar) with soft UI sounds placed where the film's messages,
ticks, clicks and scene changes happen.

    python3 video/music.py SFX.json SECONDS OUT.wav

SFX.json is the list the film exports (window.SFX): [{t, kind, gain}, ...].
Only numpy: the pads are drawn from a few harmonics instead of being filtered, the drums
from shaped noise.
"""
import json
import sys
import wave

import numpy as np

SR = 48000
BPM = 100
BEAT = 60 / BPM
BAR = 4 * BEAT
rng = np.random.default_rng(7)

sfx_events = json.load(open(sys.argv[1]))
TOTAL = float(sys.argv[2])
OUT = sys.argv[3]
N = int((TOTAL + 0.5) * SR)
L = np.zeros(N)
R = np.zeros(N)


def midi(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def place(buf, start, sig, gain=1.0):
    i = int(start * SR)
    if i >= len(buf) or i + len(sig) <= 0:
        return
    j = min(len(buf), i + len(sig))
    k0 = max(0, -i)
    buf[max(i, 0):j] += sig[k0:j - i] * gain


def tone(freq, dur, harmonics=((1, 1.0),), detune=0.0, phase=0.0):
    t = np.arange(int(dur * SR)) / SR
    out = np.zeros_like(t)
    for h, a in harmonics:
        out += a * np.sin(2 * np.pi * freq * h * (1 + detune) * t + phase * h)
    return out


def env_adsr(n, a, d, s, r):
    e = np.ones(n) * s
    na, nd, nr = int(a * SR), int(d * SR), int(r * SR)
    na = min(na, n)
    e[:na] = np.linspace(0, 1, na, endpoint=False)
    nd = min(nd, max(0, n - na))
    e[na:na + nd] = np.linspace(1, s, nd, endpoint=False)
    if nr:
        e[-nr:] *= np.linspace(1, 0, nr)
    return e


def bandnoise(dur, lo, hi):
    n = int(dur * SR)
    x = rng.standard_normal(n)
    f = np.fft.rfft(x)
    fr = np.fft.rfftfreq(n, 1 / SR)
    f[(fr < lo) | (fr > hi)] = 0
    y = np.fft.irfft(f, n)
    return y / (np.abs(y).max() + 1e-9)


# ---- the song -------------------------------------------------------------------------------
# chords (MIDI): C, G, Am, F, voiced close around middle C
CHORDS = [[60, 64, 67], [59, 62, 67], [57, 60, 64], [57, 60, 65]]
ROOTS = [36, 43, 45, 41]
bars = int(np.ceil(TOTAL / BAR)) + 1
end_bar = TOTAL / BAR


def section(b):
    """how full the arrangement is at bar b: 0 intro, 1 groove, 2 lighter (privacy / how it fits), 3 outro"""
    t = b * BAR
    if t < 7.0:
        return 0
    if TOTAL - t < 7.5:
        return 3
    if 61.0 <= t < 69.0:
        return 2
    return 1


PAD_H = ((1, 1.0), (2, .42), (3, .22), (4, .12), (5, .06))
duck = np.ones(N)
pad = np.zeros(N)
bass = np.zeros(N)
arpL = np.zeros(N)
arpR = np.zeros(N)
drums = np.zeros(N)

for b in range(bars):
    t0 = b * BAR
    if t0 > TOTAL:
        break
    sec = section(b)
    ch = CHORDS[b % 4]
    # pad: every bar, swelling in, two slightly detuned voices for width
    for k, n in enumerate(ch + [ch[0] + 12]):
        for side, det in ((0, -0.0025), (1, 0.0025)):
            s = tone(midi(n), BAR + 0.9, PAD_H, detune=det, phase=k)
            s *= env_adsr(len(s), 0.55, 0.4, 0.8, 0.9) * (0.055 if sec != 3 else 0.065)
            place(pad if side == 0 else pad, t0, s * (0.5 if side else 0.5))
    if sec in (1, 2, 3):
        # bass: root on 1, a passing eighth before 3, the fifth on 4 (lighter section: whole notes)
        root = ROOTS[b % 4]
        pattern = [(0, root, 1.0), (1.5, root, .7), (2, root + 12, .55), (3, root + 7, .7)] if sec == 1 else [(0, root, .9)]
        for beat, n, g in pattern:
            d = BEAT * (1.4 if sec == 1 else 3.8)
            s = tone(midi(n), d, ((1, 1.0), (2, .25), (3, .08)))
            s *= env_adsr(len(s), 0.008, 0.25, 0.55, 0.12) * 0.16 * g
            place(bass, t0 + beat * BEAT, s)
    if sec in (1, 2, 0) and t0 >= 2.4:
        # a soft plucked arpeggio in eighths, chord tones climbing
        notes = [ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[1] + 24, ch[2] + 12, ch[1] + 12, ch[0] + 24, ch[2] + 12]
        for i, n in enumerate(notes):
            if sec == 0 and i % 2:
                continue
            s = tone(midi(n), 0.42, ((1, 1.0), (2, .3), (3, .1)))
            s *= np.exp(-np.arange(len(s)) / SR * 9) * (0.05 if sec != 2 else 0.04)
            at = t0 + i * BEAT / 2
            place(arpL, at, s)
            place(arpR, at, s * 0.6)
            # ping-pong echoes
            place(arpR, at + 0.45, s * 0.35)
            place(arpL, at + 0.9, s * 0.16)
    if sec == 1:
        for beat in range(4):
            at = t0 + beat * BEAT
            if beat in (0, 2):     # kick
                n = int(0.42 * SR); tt = np.arange(n) / SR
                f = 45 + 85 * np.exp(-tt * 28)
                k = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt * 9) * 0.55
                place(drums, at, k)
                # the pad and bass lean back for a moment on each kick
                i = int(at * SR); m = min(N - i, int(0.32 * SR))
                if m > 0:
                    duck[i:i + m] = np.minimum(duck[i:i + m], 0.55 + 0.45 * np.linspace(0, 1, m) ** 1.5)
            else:                  # a soft snap on 2 and 4
                s = bandnoise(0.16, 1400, 6000) * np.exp(-np.arange(int(0.16 * SR)) / SR * 30) * 0.13
                place(drums, at, s)
            for half in (0.5,):    # off-beat shaker
                s = bandnoise(0.06, 6000, 14000) * np.exp(-np.arange(int(0.06 * SR)) / SR * 60) * 0.05
                place(drums, at + half * BEAT, s)

# the last chord rings, with a bell on top
last = int(end_bar) * BAR
bell = sum(tone(midi(n), 3.0, ((1, 1.0), (2.76, .25), (5.4, .08))) for n in (84, 91))
bell *= np.exp(-np.arange(len(bell)) / SR * 1.6) * 0.04
place(arpL, TOTAL - 4.6, bell)
place(arpR, TOTAL - 4.6, bell * .8)

music_L = (pad * duck) + bass * duck + arpL + drums
music_R = (pad * duck) + bass * duck + arpR + drums
# fade in the first second, fade out over the last four
n_in, n_out = int(1.0 * SR), int(4.0 * SR)
fade = np.ones(N)
fade[:n_in] = np.linspace(0, 1, n_in)
end_i = int(TOTAL * SR)
fade[end_i - n_out:end_i] = np.linspace(1, 0, n_out) ** 1.6
fade[end_i:] = 0
L += music_L * fade
R += music_R * fade

# ---- interface sounds -------------------------------------------------------------------
def pop(f0, f1, dur, bright=0.25):
    n = int(dur * SR); tt = np.arange(n) / SR
    f = f0 + (f1 - f0) * (1 - np.exp(-tt * 60))
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) + bright * np.sin(2 * ph)) * np.exp(-tt * 38)


SOUNDS = {
    'in': pop(480, 640, 0.12) * 0.20,
    'out': pop(820, 1080, 0.12, 0.35) * 0.20,
    'bloop': pop(600, 760, 0.10) * 0.12,
    'tick': pop(1800, 2100, 0.05, 0.1) * 0.10,
    'nope': np.concatenate([pop(520, 500, 0.09) * 0.14, pop(400, 380, 0.12) * 0.14]),
    'click': np.concatenate([bandnoise(0.012, 2000, 9000) * 0.12, np.zeros(10)]) + np.pad(pop(2600, 2600, 0.02, 0) * 0.08, (0, 0))[:int(0.012 * SR) + 10],
    'whoosh': bandnoise(0.55, 300, 5000) * np.sin(np.linspace(0, np.pi, int(0.55 * SR))) ** 2 * 0.045,
    'chime': sum(tone(midi(n), 1.6, ((1, 1.0), (2.76, .2))) for n in (84, 88, 91)) * np.exp(-np.arange(int(1.6 * SR)) / SR * 3.2) * 0.05,
}
for ev in sfx_events:
    s = SOUNDS.get(ev['kind'])
    if s is None or ev['t'] > TOTAL:
        continue
    g = float(ev.get('gain', 1))
    place(L, ev['t'], s * g * 0.95)
    place(R, ev['t'], s * g * 1.0)

# ---- master: gentle saturation, then -1 dBFS peak -----------------------------------------
mix = np.stack([L, R])
mix = np.tanh(mix * 1.4) / np.tanh(1.4)
mix *= 10 ** (-1 / 20) / (np.abs(mix).max() + 1e-9)
pcm = (mix.T * 32767).astype('<i2')
with wave.open(OUT, 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print(f'{OUT}  {TOTAL:.1f}s  {len(sfx_events)} sounds')
