import type { Channel } from "@/lib/adapters/automation";
import { CHANNELS } from "./words";

const SHAPES: Record<Channel, React.ReactNode> = {
  whatsapp: (
    <>
      <path d="M3.6 20.4 4.8 16a8.5 8.5 0 1 1 3.3 3.2z" />
      <path d="M9.2 8.6c-.5 3.1 3.1 6.7 6.2 6.2l.4-1.7-2-1-1 .9c-1-.4-1.8-1.2-2.2-2.2l.9-1-1-2z" />
    </>
  ),
  instagram: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
      <circle cx="12" cy="12" r="3.9" />
      <path d="M16.9 7.1h.01" />
    </>
  ),
  messenger: (
    <>
      <path d="M12 3.4c-5 0-8.8 3.6-8.8 8.3 0 2.5 1.1 4.7 2.9 6.2v2.9l2.7-1.5c1 .3 2.1.5 3.2.5 5 0 8.8-3.6 8.8-8.2S17 3.4 12 3.4z" />
      <path d="m7.6 13.6 3-3.1 2.8 2.2 3-2.9" />
    </>
  ),
};

/** Drawn in one line like the rest of the desk's icons; the app is named for screen readers. */
export function ChannelIcon({ channel, size = 18 }: { channel: Channel; size?: number }) {
  return (
    <svg role="img" aria-label={CHANNELS[channel]} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      {SHAPES[channel]}
    </svg>
  );
}
