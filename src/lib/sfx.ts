// Renders small procedural sound effects to WAV blobs using an OfflineAudioContext,
// so the sound-effects library works without shipping any binary audio assets.

function encodeWav(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length * numChannels * 2 + 44;
  const arrayBuffer = new ArrayBuffer(length);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, "RIFF");
  view.setUint32(4, length - 8, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, length - 44, true);

  let offset = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(ch)[i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([arrayBuffer], { type: "audio/wav" });
}

export type SfxKind = "whoosh" | "pop" | "ding" | "click" | "riser" | "impact";

export const SFX_LIBRARY: { kind: SfxKind; label: string; duration: number }[] = [
  { kind: "pop", label: "Pop", duration: 0.25 },
  { kind: "click", label: "Click", duration: 0.12 },
  { kind: "ding", label: "Ding", duration: 0.9 },
  { kind: "whoosh", label: "Whoosh", duration: 0.6 },
  { kind: "riser", label: "Riser", duration: 1.4 },
  { kind: "impact", label: "Impact", duration: 0.8 },
];

export async function renderSfx(kind: SfxKind): Promise<Blob> {
  const meta = SFX_LIBRARY.find((s) => s.kind === kind)!;
  const sampleRate = 44100;
  const length = Math.ceil(meta.duration * sampleRate);
  const ctx = new OfflineAudioContext(1, length, sampleRate);

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);

  const now = 0;
  switch (kind) {
    case "pop":
      osc.type = "sine";
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
      gain.gain.setValueAtTime(0.8, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + meta.duration);
      break;
    case "click":
      osc.type = "square";
      osc.frequency.setValueAtTime(1000, now);
      gain.gain.setValueAtTime(0.5, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + meta.duration);
      break;
    case "ding":
      osc.type = "sine";
      osc.frequency.setValueAtTime(1568, now);
      gain.gain.setValueAtTime(0.6, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + meta.duration);
      break;
    case "whoosh": {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(80, now);
      osc.frequency.exponentialRampToValueAtTime(600, now + meta.duration * 0.7);
      osc.frequency.exponentialRampToValueAtTime(50, now + meta.duration);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.5, now + meta.duration * 0.3);
      gain.gain.exponentialRampToValueAtTime(0.001, now + meta.duration);
      break;
    }
    case "riser":
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(100, now);
      osc.frequency.exponentialRampToValueAtTime(1800, now + meta.duration);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.linearRampToValueAtTime(0.5, now + meta.duration * 0.9);
      gain.gain.exponentialRampToValueAtTime(0.001, now + meta.duration);
      break;
    case "impact":
      osc.type = "triangle";
      osc.frequency.setValueAtTime(90, now);
      osc.frequency.exponentialRampToValueAtTime(40, now + meta.duration);
      gain.gain.setValueAtTime(0.9, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + meta.duration);
      break;
  }

  osc.start(now);
  osc.stop(now + meta.duration);

  const rendered = await ctx.startRendering();
  return encodeWav(rendered);
}
