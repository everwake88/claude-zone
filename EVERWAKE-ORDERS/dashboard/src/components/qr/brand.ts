import type { CSSProperties } from 'react';
import { inkOf, mix, onColor, signOf } from '@/lib/colour';

// the restaurant's colour, and what reads on it, for its customers' pages
export function brandVars(color: string | null): CSSProperties {
  const brand = color || '#0B222E';
  return { '--brand': brand, '--brand-on': onColor(brand), '--brand-wash': mix(brand, '#FFFFFF', 0.9), '--brand-deep': inkOf(brand), '--sign': signOf(brand), '--sign-on': onColor(signOf(brand)) } as CSSProperties;
}
