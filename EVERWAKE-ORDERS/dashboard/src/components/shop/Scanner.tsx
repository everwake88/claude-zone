'use client';
import { Flashlight, FlashlightOff, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cx } from '@/lib/format';
import { useT } from '@/lib/i18n';

// Reads a product's barcode with the phone's camera. Android's browser reads barcodes by itself; an iPhone
// or a laptop uses a small reader kept on our own site and fetched only when the camera opens.
type Read = (video: HTMLVideoElement) => Promise<string | null>;
interface Detector { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
type DetectorClass = { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };

async function reader(): Promise<Read> {
  const Native = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (Native) {
    const has = await Native.getSupportedFormats?.().catch(() => [] as string[]) || [];
    if (has.includes('ean_13')) {
      const d = new Native({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'].filter(f => has.includes(f)) });
      return async v => (await d.detect(v))[0]?.rawValue || null;
    }
  }
  const { prepareZXingModule, readBarcodes } = await import('zxing-wasm/reader');
  const wasm = new URL('zxing-wasm/reader/zxing_reader.wasm', import.meta.url).href;
  await prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => path.endsWith('.wasm') ? wasm : prefix + path }, fireImmediately: true });
  const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true })!;
  return async v => {
    // the middle of the picture, where the frame on the screen is
    const w = v.videoWidth, h = v.videoHeight, sw = w * 0.9, sh = Math.min(h * 0.6, sw * 0.6), k = Math.min(1, 900 / sw);
    if (!w) return null;
    c.width = sw * k; c.height = sh * k;
    g.drawImage(v, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, c.width, c.height);
    const found = await readBarcodes(g.getImageData(0, 0, c.width, c.height), { formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'Code39'], tryHarder: true, maxNumberOfSymbols: 1 });
    return found.find(x => x.isValid)?.text || null;
  };
}

let audio: AudioContext | null = null;
// the till's beep: high when the product is known, low twice when it is not
export function beep(ok: boolean) {
  try {
    audio = audio || new AudioContext();
    (ok ? [[1760, 0]] : [[330, 0], [330, 0.16]]).forEach(([f, at]) => {
      const o = audio!.createOscillator(), g = audio!.createGain(), t = audio!.currentTime + at;
      o.frequency.value = f; o.type = ok ? 'sine' : 'square';
      g.gain.setValueAtTime(ok ? 0.25 : 0.08, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      o.connect(g).connect(audio!.destination); o.start(t); o.stop(t + 0.13);
    });
    navigator.vibrate?.(ok ? 40 : [60, 60, 60]);
  } catch { /* no sound before the page is touched once */ }
}

// onScan says whether the product is known: the frame turns green or red for a moment.
export function Scanner({ onScan, onClose, className }: { onScan: (code: string) => boolean | void; onClose: () => void; className?: string }) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const scan = useRef(onScan); scan.current = onScan;
  const track = useRef<MediaStreamTrack | null>(null);
  const [problem, setProblem] = useState<'none' | 'denied' | 'missing' | 'reader'>('none');
  const [ready, setReady] = useState(false);
  const [hit, setHit] = useState<{ ok: boolean; n: number } | null>(null);
  const [torch, setTorch] = useState<boolean | null>(null);          // null = this phone has no light to switch on

  useEffect(() => {
    let gone = false, timer: ReturnType<typeof setTimeout>, stream: MediaStream | null = null;
    let last = '', seen = 0;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setProblem('missing'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      } catch (e) { if (!gone) setProblem((e as Error).name === 'NotAllowedError' ? 'denied' : 'missing'); return; }
      const v = video.current;
      if (gone || !v) { stream.getTracks().forEach(x => x.stop()); return; }
      track.current = stream.getVideoTracks()[0];
      if ((track.current.getCapabilities?.() as { torch?: boolean } | undefined)?.torch) setTorch(false);
      v.srcObject = stream;
      await v.play().catch(() => null);
      let read: Read;
      try { read = await reader(); } catch { if (!gone) setProblem('reader'); return; }
      if (gone) return;
      setReady(true);
      const look = async () => {
        const code = v.readyState >= 2 && document.visibilityState === 'visible' ? await read(v).catch(() => null) : null;
        if (gone) return;
        const now = Date.now();
        // the same barcode counts again only after it has left the picture for a moment
        if (code) {
          if (code !== last || now - seen > 900) { const ok = scan.current(code) !== false; beep(ok); setHit({ ok, n: now }); }
          last = code; seen = now;
        }
        timer = setTimeout(look, 90);
      };
      look();
    })();
    return () => { gone = true; clearTimeout(timer); stream?.getTracks().forEach(x => x.stop()); };
  }, []);
  useEffect(() => { if (!hit) return; const h = setTimeout(() => setHit(null), 500); return () => clearTimeout(h); }, [hit]);

  const light = () => { const on = !torch; track.current?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).then(() => setTorch(on), () => setTorch(null)); };
  const words = { denied: t('The camera is blocked for this site. Allow it in the browser’s settings, then open the scanner again.'),
                  missing: t('No camera found on this device. Type the barcode, or plug in a barcode scanner.'),
                  reader: t('The barcode reader could not load. Check the internet and open the scanner again.'), none: '' }[problem];
  return (
    <div className={cx('relative overflow-hidden rounded-[var(--ui-radius-inner)] bg-navy-deep text-white', className)}>
      {problem === 'none' ? <>
        <video ref={video} playsInline muted className="block h-full w-full object-cover" />
        <div aria-hidden className={cx('pointer-events-none absolute inset-x-[8%] top-1/2 h-[46%] -translate-y-1/2 rounded-2xl border-[3px] shadow-[0_0_0_999px_rgba(7,24,34,.45)] transition-colors duration-100',
          hit ? (hit.ok ? 'border-[#4ade80]' : 'border-[#f87171]') : 'border-white/85')} />
        <p className="absolute inset-x-0 bottom-3 text-center text-sm font-medium" aria-live="polite">{ready ? t('Point at the barcode') : t('Opening the camera…')}</p>
      </> : <p role="alert" className="flex h-full items-center justify-center px-8 py-10 text-center text-sm leading-relaxed">{words}</p>}
      <div className="absolute end-2 top-2 flex gap-2">
        {torch !== null && <button type="button" onClick={light} aria-pressed={torch} aria-label={t('Light')}
          className="flex size-11 items-center justify-center rounded-full bg-black/45 active:scale-95">{torch ? <Flashlight className="size-5" /> : <FlashlightOff className="size-5" />}</button>}
        <button type="button" onClick={onClose} aria-label={t('Close the scanner')} className="flex size-11 items-center justify-center rounded-full bg-black/45 active:scale-95"><X className="size-5" /></button>
      </div>
    </div>
  );
}
