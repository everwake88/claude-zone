'use client';
import { useEffect, useRef, useState } from 'react';

// long lists show a part, and more when its end comes near: thousands of rows would slow a phone down
export function useWindowed(total: number, key: string, step = 60) {
  const [n, setN] = useState(step);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => setN(step), [key, step]);
  useEffect(() => {
    const el = end.current;
    if (!el || n >= total) return;
    const io = new IntersectionObserver(e => { if (e[0].isIntersecting) setN(x => x + step); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [n, total, step]);
  return { n, end: <div ref={end} aria-hidden className="h-px" /> };
}
