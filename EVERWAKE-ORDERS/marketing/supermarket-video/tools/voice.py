"""The recorded voice, cut into its lines and laid on the film's timing.
    python3 tools/voice.py measure [words.json]   -> script/voice.json, script/words.json (then run lines.py and build.mjs)
    python3 tools/voice.py lay                    -> out/voice.wav (then tools/mix.mjs film out out/voice.wav)
words.json: [[start, end, "word"], ...] for the whole recording, from any speech-to-text tool.
"""
import difflib, json, pathlib, re, subprocess, sys
here = pathlib.Path(__file__).resolve().parent.parent
REC = here / 'audio/voice.mp3'
# where each line is spoken in the recording, in seconds
CUT = dict(a=(0.0, 9.67), b=(10.14, 14.88), c=(15.25, 21.18), d=(21.48, 29.86), e=(30.37, 35.48), f=(35.87, 42.54), g=(42.88, 47.04),
           h=(47.41, 51.50), i=(51.91, 56.45), j=(56.86, 61.54), k=(61.90, 66.92), l=(67.36, 69.81), m=(70.20, 75.32), n=(75.66, 80.53),
           o=(80.83, 85.48), p=(85.80, 89.47), q=(89.78, 94.82), r=(95.06, 99.57), s=(99.94, 106.53), t=(106.84, 112.56), u=(112.82, 117.61),
           v=(117.96, 122.17), w=(122.54, 126.16))
norm = lambda x: re.sub('[ىي]', 'ي', re.sub('[أإآا]', 'ا', re.sub(r'[^\w]', '', x))).replace('ة', 'ه').lower()

def written(text):
    """each written word and the fraction of the line at which the estimate puts it (the scale the scenes are written on)"""
    t, out = 0.0, []
    for tok in text.replace('الـ ', 'الـ').split():
        for part in [p for p in re.split('(…)', tok) if p]:
            if re.sub(r'[…،؟.:«»]', '', part): out.append([norm(part), t]); t += 1 / 2.7
            t += 0.28 * part.count('…') + 0.12 * len(re.findall('[،؟:]', part))
    return [(w, x / (t + 0.25)) for w, x in out]

def measure(words):
    import lines
    log = subprocess.run(['ffmpeg', '-hide_banner', '-i', str(REC), '-af', 'silencedetect=n=-38dB:d=0.18', '-f', 'null', '-'], capture_output=True, text=True).stderr
    quiet = [(float(e) - float(d), float(e)) for e, d in re.findall(r'silence_end: ([\d.]+) \| silence_duration: ([\d.]+)', log)]
    text = {i: t for s in lines.SCENES for i, t in s[3]}
    warp = {}
    for lid, (s, e) in CUT.items():
        W = written(text[lid]); H = [(norm(w), a) for a, b, w in words if s - 0.35 <= a < e - 0.03]
        n, m = len(W), len(H)
        sim = lambda x, y: difflib.SequenceMatcher(None, x, y).ratio()
        D = [[0.0] * (m + 1) for _ in range(n + 1)]
        for i in range(n):
            for j in range(m): D[i + 1][j + 1] = max(D[i][j + 1], D[i + 1][j], D[i][j] + (sim(W[i][0], H[j][0]) if sim(W[i][0], H[j][0]) > 0.55 else -1))
        pts, i, j = [], n, m
        while i and j:
            if D[i][j] == D[i - 1][j]: i -= 1
            elif D[i][j] == D[i][j - 1]: j -= 1
            else: i -= 1; j -= 1; pts.append((W[i][1], H[j][1], W[i][0]))
        w = [(0, 0)]
        for f, at, word in reversed(pts):
            for a, b in quiet:
                if a - 0.12 <= at < b: at = b          # a word starts when the pause ends
            r = (at - s) / (e - s)
            if f > w[-1][0] + 0.02 and r > w[-1][1] + 0.01 and r < 0.985: w.append((round(f, 3), round(r, 3)))
        warp[lid] = w + [(1, 1)]
        print(lid, f'{len(pts)}/{n} words', 'largest shift %.2f s' % max(abs(f - r) * (e - s) for f, r in w))
    (here / 'script/voice.json').write_text(json.dumps({k: round(e - s, 2) for k, (s, e) in CUT.items()}))
    (here / 'script/words.json').write_text(json.dumps(warp))

def lay():
    T = json.loads((here / 'script/timing.json').read_text()); at = {l['id']: s['start'] + l['at'] for s in T['scenes'] for l in s['lines']}
    g = []
    for k, (s, e) in CUT.items():
        a, b = max(0, s - 0.06), e + 0.1
        g.append(f'[0:a]atrim={a}:{b},asetpts=PTS-STARTPTS,afade=t=in:d=0.03,afade=t=out:st={b - a - 0.06}:d=0.06,adelay={round((at[k] - (s - a)) * 1000)}[{k}]')
    (here / 'out').mkdir(exist_ok=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', str(REC), '-filter_complex', ';'.join(g) + ';' + ''.join(f'[{k}]' for k in CUT)
        + f"amix=inputs={len(CUT)}:normalize=0:dropout_transition=0,apad,atrim=0:{T['total']},loudnorm=I=-16:TP=-1.5:LRA=11[v]", '-map', '[v]', '-ar', '48000', str(here / 'out/voice.wav')], check=True)

if __name__ == '__main__':
    sys.path.insert(0, str(here / 'tools'))
    lay() if sys.argv[1] == 'lay' else measure(json.loads(pathlib.Path(sys.argv[2]).read_text()))
