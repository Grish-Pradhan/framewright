class AudioEngine {
  private ctx: AudioContext | null = null;
  private sources = new Map<string, { source: MediaElementAudioSourceNode; gain: GainNode }>();

  getContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  /** Route a media element through a per-element GainNode to the speakers.
   *  Safe to call repeatedly; only wires up once per element. */
  ensureRouted(mediaId: string, el: HTMLMediaElement): GainNode {
    const existing = this.sources.get(mediaId);
    if (existing) return existing.gain;

    const ctx = this.getContext();
    const source = ctx.createMediaElementSource(el);
    const gain = ctx.createGain();
    source.connect(gain);
    gain.connect(ctx.destination);
    this.sources.set(mediaId, { source, gain });
    return gain;
  }

  setGain(mediaId: string, value: number) {
    const entry = this.sources.get(mediaId);
    if (entry) entry.gain.gain.value = Math.max(0, value);
  }

  /** Temporarily also route a media's gain to a recording destination (used during export). */
  tapForRecording(mediaId: string, dest: MediaStreamAudioDestinationNode) {
    const entry = this.sources.get(mediaId);
    entry?.gain.connect(dest);
  }

  untapFromRecording(mediaId: string, dest: MediaStreamAudioDestinationNode) {
    const entry = this.sources.get(mediaId);
    try {
      entry?.gain.disconnect(dest);
    } catch {
      // already disconnected
    }
  }

  createRecordingDestination(): MediaStreamAudioDestinationNode {
    return this.getContext().createMediaStreamDestination();
  }
}

export const audioEngine = new AudioEngine();
