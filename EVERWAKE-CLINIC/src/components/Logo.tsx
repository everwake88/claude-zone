/** The clinic's own logo, on a white card: logos are drawn for paper, whatever colour is behind them here. */
export function Logo({ src, className }: { src: string; className?: string }) {
  return (
    <span className={`inline-flex items-center justify-center rounded-control bg-white p-1.5 ${className ?? "h-14 min-w-14"}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" className="h-full max-w-36 object-contain" />
    </span>
  );
}
