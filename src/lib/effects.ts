import type { EffectInstance } from "../types";

// Cheap deterministic pseudo-random noise so effects are stable frame-to-frame
// for a given time value (avoids needing a seeded RNG library).
function pseudoNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

interface EffectContext {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  time: number; // absolute seconds, drives animated effects like shake/flash/grain
}

/** Returns a translation {dx, dy} to apply to the source draw for effects like shake/zoom. */
export function getEffectDrawOffset(effects: EffectInstance[], time: number): { dx: number; dy: number; scale: number } {
  let dx = 0;
  let dy = 0;
  let scale = 1;
  for (const fx of effects) {
    const amt = fx.intensity / 100;
    if (fx.kind === "shake") {
      const freq = 18;
      dx += (pseudoNoise(time * freq) - 0.5) * 24 * amt;
      dy += (pseudoNoise(time * freq + 91) - 0.5) * 24 * amt;
    }
    if (fx.kind === "zoom") {
      scale *= 1 + 0.3 * amt * (0.5 + 0.5 * Math.sin(time * 2));
    }
  }
  return { dx, dy, scale };
}

/** Apply post-processing effects that need pixel access or overlay compositing.
 *  Call after the base frame (video/image + filters + transform) has been drawn. */
export function applyPostEffects(effects: EffectInstance[], { ctx, width, height, time }: EffectContext): void {
  for (const fx of effects) {
    const amt = fx.intensity / 100;
    switch (fx.kind) {
      case "glow": {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = 0.25 * amt;
        ctx.filter = `blur(${8 * amt + 2}px)`;
        ctx.drawImage(ctx.canvas, 0, 0, width, height);
        ctx.restore();
        break;
      }
      case "rgbSplit": {
        const offset = 6 * amt;
        const frame = ctx.getImageData(0, 0, width, height);
        ctx.save();
        ctx.globalCompositeOperation = "screen";
        const tmp = document.createElement("canvas");
        tmp.width = width;
        tmp.height = height;
        const tctx = tmp.getContext("2d")!;
        tctx.putImageData(frame, 0, 0);
        ctx.drawImage(tmp, -offset, 0);
        ctx.globalCompositeOperation = "screen";
        ctx.drawImage(tmp, offset, 0);
        ctx.restore();
        break;
      }
      case "vhs": {
        ctx.save();
        // scanlines
        ctx.globalAlpha = 0.15 * amt + 0.05;
        ctx.fillStyle = "#000000";
        for (let y = 0; y < height; y += 3) {
          ctx.fillRect(0, y, width, 1);
        }
        ctx.restore();
        // subtle chroma shift
        applyPostEffects([{ id: fx.id + "-rgb", kind: "rgbSplit", intensity: fx.intensity * 0.4 }], {
          ctx,
          width,
          height,
          time,
        });
        break;
      }
      case "filmGrain":
      case "noise": {
        const density = fx.kind === "noise" ? 0.5 : 0.25;
        ctx.save();
        ctx.globalAlpha = (fx.kind === "noise" ? 0.4 : 0.2) * amt;
        const dotCount = Math.floor(width * height * 0.0006 * density * amt);
        ctx.fillStyle = "#ffffff";
        for (let i = 0; i < dotCount; i++) {
          const nx = pseudoNoise(time * 1000 + i) * width;
          const ny = pseudoNoise(time * 1000 + i + 500) * height;
          ctx.fillRect(nx, ny, 1, 1);
        }
        ctx.restore();
        break;
      }
      case "glitch": {
        if (pseudoNoise(Math.floor(time * 6)) > 1 - 0.5 * amt) {
          const sliceH = 8 + Math.floor(pseudoNoise(time * 13) * 30);
          const y = Math.floor(pseudoNoise(time * 7) * height);
          const shift = (pseudoNoise(time * 21) - 0.5) * 40 * amt;
          const frame = ctx.getImageData(0, Math.max(0, y - sliceH), width, Math.min(sliceH, height - y));
          ctx.putImageData(frame, shift, Math.max(0, y - sliceH));
        }
        break;
      }
      case "flash": {
        const pulse = Math.max(0, Math.sin(time * 10));
        if (pulse > 0.85) {
          ctx.save();
          ctx.globalAlpha = (pulse - 0.85) * 6 * amt;
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);
          ctx.restore();
        }
        break;
      }
      case "motionBlur": {
        ctx.save();
        ctx.globalAlpha = 0.35 * amt;
        ctx.drawImage(ctx.canvas, -6 * amt, 0, width, height);
        ctx.restore();
        break;
      }
      case "blur": {
        // Handled primarily via CSS filter on the source draw; nothing extra here.
        break;
      }
    }
  }
}

export const EFFECT_LABELS: Record<EffectInstance["kind"], string> = {
  blur: "Blur",
  glow: "Glow",
  shake: "Shake",
  zoom: "Zoom Pulse",
  rgbSplit: "RGB Split",
  vhs: "VHS",
  filmGrain: "Film Grain",
  glitch: "Glitch",
  motionBlur: "Motion Blur",
  flash: "Flash",
  noise: "Noise",
};
