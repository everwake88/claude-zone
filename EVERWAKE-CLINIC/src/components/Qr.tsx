import { qrPath } from "@/lib/qr";

export function Qr({ text, label, className }: { text: string; label: string; className: string }) {
  const { size, path } = qrPath(text);
  return (
    <svg viewBox={`-2 -2 ${size + 4} ${size + 4}`} role="img" aria-label={label} shapeRendering="crispEdges" className={className}>
      <path d={path} fill="#0b222e" />
    </svg>
  );
}
