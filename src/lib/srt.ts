import type { CaptionCue } from "../types";
import { newId } from "./id";

function timeToSeconds(t: string): number {
  // 00:00:01,234
  const m = t.trim().match(/(\d+):(\d{2}):(\d{2})[,.](\d{3})/);
  if (!m) return 0;
  const [, h, min, s, ms] = m;
  return Number(h) * 3600 + Number(min) * 60 + Number(s) + Number(ms) / 1000;
}

function secondsToTime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec - Math.floor(sec)) * 1000);
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

export function parseSrt(content: string): CaptionCue[] {
  const blocks = content
    .replace(/\r/g, "")
    .split(/\n\n+/)
    .map((b) => b.trim())
    .filter(Boolean);

  const cues: CaptionCue[] = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    // Optional leading index line
    let idx = 0;
    if (/^\d+$/.test(lines[0])) idx = 1;
    const timeLine = lines[idx];
    const match = timeLine?.match(/([\d:,.]+)\s*-->\s*([\d:,.]+)/);
    if (!match) continue;
    const text = lines.slice(idx + 1).join("\n");
    cues.push({
      id: newId(),
      start: timeToSeconds(match[1]),
      end: timeToSeconds(match[2]),
      text,
      style: {
        fontFamily: "Inter",
        fontSize: 32,
        color: "#ffffff",
        backgroundColor: "rgba(0,0,0,0.6)",
        position: "bottom",
      },
    });
  }
  return cues;
}

export function toSrt(cues: CaptionCue[]): string {
  return cues
    .slice()
    .sort((a, b) => a.start - b.start)
    .map((cue, i) => `${i + 1}\n${secondsToTime(cue.start)} --> ${secondsToTime(cue.end)}\n${cue.text}\n`)
    .join("\n");
}
