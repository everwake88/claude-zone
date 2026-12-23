/** How loud, 0 to 1, below which 120 ms of sound counts as silence. */
export const SILENCE = 0.004;

export type MicProblem = "denied" | "no_mic" | "unsupported" | "busy"
  /** The phone wants a tap before it lets sound start. */
  | "tap";
export class MicError extends Error {
  constructor(readonly reason: MicProblem) { super(reason); }
}

export type Microphone = { stop(): void };

let context: AudioContext | null = null;
/** Phones only let sound start from a tap. Call it in the tap itself; later starts reuse it. */
export function wakeAudio() {
  context ??= new AudioContext();
  void context.resume();
}

/**
 * Opens the microphone and hands over 16 kHz pieces of it. Nothing is recorded: no MediaRecorder, no
 * file, no copy (SPEC rule 2).
 * @param clean the browser's noise and echo removal. Off by default: it is made for one mouth near the phone, and swallows whoever sits further away.
 */
export async function openMicrophone(on: { sound(pcm: ArrayBuffer, level: number): void; lost(): void; muted(yes: boolean): void }, clean: boolean): Promise<Microphone> {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined") throw new MicError("unsupported");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: clean, noiseSuppression: clean, autoGainControl: true } });
  } catch (e) {
    const name = e instanceof DOMException ? e.name : "";
    throw new MicError(name === "NotAllowedError" ? "denied" : name === "NotFoundError" ? "no_mic" : name === "NotReadableError" ? "busy" : "unsupported");
  }
  wakeAudio();
  const ctx = context!;
  try {
    await ctx.audioWorklet.addModule("/mic-worklet.js"); // the same address twice loads once
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    throw new MicError("unsupported");
  }
  if (ctx.state !== "running") await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1500))]);
  if (ctx.state !== "running") {
    stream.getTracks().forEach((t) => t.stop());
    throw new MicError("tap");
  }
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "mic", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
  node.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => on.sound(data.pcm, data.level);
  source.connect(node);

  const [track] = stream.getAudioTracks();
  // A phone call takes the microphone away without ending anything.
  const mute = () => on.muted(true);
  const unmute = () => { void ctx.resume(); on.muted(false); };
  track!.addEventListener("ended", on.lost);
  track!.addEventListener("mute", mute);
  track!.addEventListener("unmute", unmute);
  const state = () => { if (ctx.state !== "running") on.muted(true); else on.muted(track!.muted); };
  ctx.addEventListener("statechange", state);
  return {
    stop() {
      ctx.removeEventListener("statechange", state);
      track!.removeEventListener("ended", on.lost);
      node.port.onmessage = null;
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.suspend(); // nothing to listen to, nothing to spend the battery on
    },
  };
}
