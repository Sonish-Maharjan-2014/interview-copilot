import { encodeWav, SAMPLE_RATE } from "./wav";

const FRAME = 1024; // ~64 ms per frame at 16 kHz
const FRAME_MS = (FRAME / SAMPLE_RATE) * 1000;
const PRE_ROLL_FRAMES = 5;
const MIN_SPEECH_SECONDS = 0.35;
const MAX_PHRASE_MS = 30_000;

const WORKLET_SOURCE = `
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${FRAME}); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor("capture", Capture);`;
const workletUrl = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: "application/javascript" }));

export interface VadOptions {
  threshold: number;
  silenceMs: number;
}

interface SegmenterCallbacks {
  onSegment: (wav: Blob) => void;
  onLevel?: (rms: number) => void;
  /** Read on every frame so settings changes apply live. */
  getOptions: () => VadOptions;
}

/** Captures a MediaStream, detects speech with an energy-based VAD and emits WAV phrases. */
export class SpeechSegmenter {
  private ctx?: AudioContext;
  private src?: MediaStreamAudioSourceNode;
  private node?: AudioWorkletNode;
  private preRoll: Float32Array[] = [];
  private frames: Float32Array[] = [];
  private speechFrames = 0;
  private silentFrames = 0;
  private active = false;
  private readonly stream: MediaStream;
  private readonly callbacks: SegmenterCallbacks;

  constructor(stream: MediaStream, callbacks: SegmenterCallbacks) {
    this.stream = stream;
    this.callbacks = callbacks;
  }

  async start(): Promise<void> {
    this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    await this.ctx.audioWorklet.addModule(workletUrl);
    this.src = this.ctx.createMediaStreamSource(new MediaStream(this.stream.getAudioTracks()));
    this.node = new AudioWorkletNode(this.ctx, "capture");
    this.node.port.onmessage = (e: MessageEvent<Float32Array>) => this.onFrame(e.data);
    // Route through a muted gain so the graph keeps pulling audio without echoing it.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.src.connect(this.node).connect(mute).connect(this.ctx.destination);
  }

  private onFrame(frame: Float32Array): void {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    const rms = Math.sqrt(sum / frame.length);
    this.callbacks.onLevel?.(rms);

    const { threshold, silenceMs } = this.callbacks.getOptions();
    const isSpeech = rms > threshold;

    if (!this.active) {
      this.preRoll.push(frame);
      if (this.preRoll.length > PRE_ROLL_FRAMES) this.preRoll.shift();
      if (isSpeech) {
        this.active = true;
        this.frames = [...this.preRoll];
        this.preRoll = [];
        this.speechFrames = 1;
        this.silentFrames = 0;
      }
      return;
    }

    this.frames.push(frame);
    if (isSpeech) {
      this.speechFrames++;
      this.silentFrames = 0;
    } else {
      this.silentFrames++;
    }
    const hangFrames = Math.round(silenceMs / FRAME_MS);
    const maxFrames = Math.round(MAX_PHRASE_MS / FRAME_MS);
    if (this.silentFrames >= hangFrames || this.frames.length >= maxFrames) this.flush();
  }

  private flush(): void {
    const enoughSpeech = this.speechFrames * (FRAME / SAMPLE_RATE) >= MIN_SPEECH_SECONDS;
    if (this.active && enoughSpeech) {
      // Keep a little trailing silence, drop the rest.
      const trimmed = this.frames.slice(0, this.frames.length - Math.max(0, this.silentFrames - 3));
      this.callbacks.onSegment(encodeWav(trimmed));
    }
    this.active = false;
    this.frames = [];
    this.speechFrames = 0;
    this.silentFrames = 0;
  }

  stop(): void {
    this.flush();
    this.node?.disconnect();
    this.src?.disconnect();
    void this.ctx?.close();
    this.stream.getTracks().forEach((t) => t.stop());
  }
}
