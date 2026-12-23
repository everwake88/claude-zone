// Turns the microphone's sound into what a speech service takes: 16 kHz, one channel, 16-bit, in
// pieces of 120 ms. Each piece goes to the page, then to the service, and is forgotten.
const RATE = 16000;
const PIECE = 1920;

class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / RATE; // how many of the device's samples make one of ours
    this.sum = 0;
    this.taken = 0;
    this.next = this.step;
    this.seen = 0;
    this.piece = new Int16Array(PIECE);
    this.filled = 0;
    this.power = 0;
  }

  process(inputs) {
    const sound = inputs[0][0];
    if (!sound) return true;
    for (let i = 0; i < sound.length; i++) {
      this.sum += sound[i];
      this.taken++;
      this.seen++;
      if (this.seen < this.next) continue;
      this.next += this.step;
      const v = Math.max(-1, Math.min(1, this.sum / this.taken));
      this.sum = 0;
      this.taken = 0;
      this.power += v * v;
      this.piece[this.filled++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      if (this.filled === PIECE) {
        this.port.postMessage({ pcm: this.piece.buffer, level: Math.sqrt(this.power / PIECE) }, [this.piece.buffer]);
        this.piece = new Int16Array(PIECE);
        this.filled = 0;
        this.power = 0;
      }
    }
    if (this.seen > 1e9) { this.seen -= 1e9; this.next -= 1e9; }
    return true;
  }
}

registerProcessor("mic", Mic);
