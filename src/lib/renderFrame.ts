import type { Clip, Project, Track } from "../types";
import { mediaPool } from "./mediaPool";
import { resolveAnimatedProps } from "./keyframes";
import { buildCssFilter, drawColorGradingOverlay } from "./filters";
import { applyPostEffects, getEffectDrawOffset } from "./effects";
import { computeTextAnimation } from "./textAnimation";

function transitionAlpha(clip: Clip, localTime: number): number {
  let alpha = 1;
  const inDur = clip.transitionIn.kind !== "none" ? clip.transitionIn.duration : 0;
  const outDur = clip.transitionOut.kind !== "none" ? clip.transitionOut.duration : 0;
  if (inDur > 0 && localTime < inDur) alpha *= localTime / inDur;
  const toEnd = clip.duration - localTime;
  if (outDur > 0 && toEnd < outDur) alpha *= Math.max(0, toEnd / outDur);
  return Math.max(0, Math.min(1, alpha));
}

export interface ActiveClip {
  track: Track;
  clip: Clip;
  localTime: number;
}

export function getActiveClips(project: Project, time: number): ActiveClip[] {
  const result: ActiveClip[] = [];
  for (const track of project.tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (time >= clip.start && time < clip.start + clip.duration) {
        result.push({ track, clip, localTime: time - clip.start });
      }
    }
  }
  return result;
}

function drawEmojiOrShape(ctx: CanvasRenderingContext2D, clip: Clip, canvasW: number, canvasH: number, localTime: number) {
  const { transform } = resolveAnimatedProps(clip, localTime);
  const sticker = clip.sticker!;
  ctx.save();
  ctx.globalAlpha = transform.opacity;
  const cx = transform.x * canvasW;
  const cy = transform.y * canvasH;
  ctx.translate(cx, cy);
  ctx.rotate((transform.rotation * Math.PI) / 180);
  const size = 96 * transform.scale;
  if (sticker.kind === "emoji") {
    ctx.font = `${size}px "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(sticker.value, 0, 0);
  } else if (sticker.kind === "shape") {
    ctx.fillStyle = sticker.color ?? "#6e5bff";
    drawShapePath(ctx, sticker.value, size);
    ctx.fill();
  }
  ctx.restore();
}

function drawShapePath(ctx: CanvasRenderingContext2D, shape: string, size: number) {
  const r = size / 2;
  ctx.beginPath();
  if (shape === "circle") {
    ctx.arc(0, 0, r, 0, Math.PI * 2);
  } else if (shape === "square") {
    ctx.rect(-r, -r, size, size);
  } else if (shape === "triangle") {
    ctx.moveTo(0, -r);
    ctx.lineTo(r, r);
    ctx.lineTo(-r, r);
    ctx.closePath();
  } else if (shape === "star") {
    for (let i = 0; i < 10; i++) {
      const radius = i % 2 === 0 ? r : r * 0.45;
      const angle = (Math.PI / 5) * i - Math.PI / 2;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  } else {
    ctx.arc(0, 0, r, 0, Math.PI * 2);
  }
}

function drawText(
  ctx: CanvasRenderingContext2D,
  content: string,
  style: Clip["text"],
  canvasW: number,
  canvasH: number,
  transform: ReturnType<typeof resolveAnimatedProps>["transform"],
  localTime: number,
  clipDuration: number
) {
  if (!style) return;
  const anim = computeTextAnimation(style.animationIn, style.animationOut, localTime, clipDuration, content.length);
  const displayText = anim.visibleChars >= 0 ? content.slice(0, anim.visibleChars) : content;

  ctx.save();
  ctx.globalAlpha = transform.opacity * anim.opacity;
  const cx = transform.x * canvasW + anim.offsetX;
  const cy = transform.y * canvasH + anim.offsetY;
  ctx.translate(cx, cy);
  ctx.rotate(((transform.rotation + anim.rotation) * Math.PI) / 180);
  ctx.scale(transform.scale * anim.scale * anim.scaleX, transform.scale * anim.scale);
  ctx.filter = anim.blur > 0 ? `blur(${anim.blur}px)` : "none";

  let weight = style.bold ? "700" : "500";
  let fontStyle = style.italic ? "italic" : "normal";
  ctx.font = `${fontStyle} ${weight} ${style.fontSize}px "${style.fontFamily}", Inter, sans-serif`;
  ctx.textAlign = style.align;
  ctx.textBaseline = "middle";

  const lines = displayText.split("\n");
  const lineHeight = style.fontSize * style.lineHeight;
  const totalHeight = lines.length * lineHeight;
  const startY = -totalHeight / 2 + lineHeight / 2;

  if (style.backgroundColor) {
    const widths = lines.map((l) => ctx.measureText(l).width + style.letterSpacing * l.length);
    const maxW = Math.max(...widths, 10);
    ctx.fillStyle = style.backgroundColor;
    ctx.fillRect(-maxW / 2 - 16, startY - lineHeight / 2 - 8, maxW + 32, totalHeight + 16);
  }

  lines.forEach((line, i) => {
    const y = startY + i * lineHeight;
    const x = style.align === "left" ? -400 : style.align === "right" ? 400 : 0;

    if (style.outlineColor && style.outlineWidth > 0) {
      ctx.lineWidth = style.outlineWidth;
      ctx.strokeStyle = style.outlineColor;
      ctx.strokeText(line, x, y);
    }
    if (style.shadow) {
      ctx.shadowColor = "rgba(0,0,0,0.6)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 4;
    } else {
      ctx.shadowBlur = 0;
    }
    ctx.fillStyle = style.color;
    if (style.underline) {
      const w = ctx.measureText(line).width;
      ctx.fillRect(x - w / 2, y + style.fontSize * 0.4, w, Math.max(2, style.fontSize * 0.05));
    }
    ctx.fillText(line, x, y);
  });

  ctx.restore();
}

function drawMediaClip(
  ctx: CanvasRenderingContext2D,
  el: HTMLVideoElement | HTMLImageElement,
  clip: Clip,
  canvasW: number,
  canvasH: number,
  localTime: number
) {
  const { transform } = resolveAnimatedProps(clip, localTime);
  const naturalW = "videoWidth" in el ? el.videoWidth || 1 : el.naturalWidth || 1;
  const naturalH = "videoHeight" in el ? el.videoHeight || 1 : el.naturalHeight || 1;
  if (!naturalW || !naturalH) return;

  const crop = clip.crop;
  const sx = crop.enabled ? crop.x * naturalW : 0;
  const sy = crop.enabled ? crop.y * naturalH : 0;
  const sw = crop.enabled ? crop.width * naturalW : naturalW;
  const sh = crop.enabled ? crop.height * naturalH : naturalH;

  const srcAspect = sw / sh;
  const canvasAspect = canvasW / canvasH;
  let baseW: number, baseH: number;
  if (srcAspect > canvasAspect) {
    baseW = canvasW;
    baseH = canvasW / srcAspect;
  } else {
    baseH = canvasH;
    baseW = canvasH * srcAspect;
  }

  const { dx, dy, scale: fxScale } = getEffectDrawOffset(clip.effects, clip.start + localTime);
  const w = baseW * transform.scale * fxScale;
  const h = baseH * transform.scale * fxScale;
  const cx = transform.x * canvasW + dx;
  const cy = transform.y * canvasH + dy;

  ctx.save();
  ctx.globalAlpha = transform.opacity * transitionAlpha(clip, localTime);
  ctx.filter = buildCssFilter(clip.filters);
  ctx.translate(cx, cy);
  ctx.rotate((transform.rotation * Math.PI) / 180);
  ctx.scale(clip.flipH ? -1 : 1, clip.flipV ? -1 : 1);

  if (clip.mask?.enabled) {
    const mask = clip.mask;
    ctx.beginPath();
    if (mask.shape === "circle") {
      ctx.ellipse(
        (mask.x + mask.width / 2 - 0.5) * w,
        (mask.y + mask.height / 2 - 0.5) * h,
        (mask.width * w) / 2,
        (mask.height * h) / 2,
        0,
        0,
        Math.PI * 2
      );
    } else {
      ctx.rect((mask.x - 0.5) * w, (mask.y - 0.5) * h, mask.width * w, mask.height * h);
    }
    ctx.clip();
  }

  try {
    if (clip.chromaKey?.enabled) {
      const buffer = document.createElement("canvas");
      buffer.width = Math.max(1, Math.round(w));
      buffer.height = Math.max(1, Math.round(h));
      const bufferCtx = buffer.getContext("2d");
      if (bufferCtx) {
        bufferCtx.drawImage(el, sx, sy, sw, sh, 0, 0, buffer.width, buffer.height);
        const pixels = bufferCtx.getImageData(0, 0, buffer.width, buffer.height);
        const key = clip.chromaKey.color.match(/^#([\da-f]{6})$/i);
        if (key) {
          const keyColor = [
            Number.parseInt(key[1].slice(0, 2), 16),
            Number.parseInt(key[1].slice(2, 4), 16),
            Number.parseInt(key[1].slice(4, 6), 16),
          ];
          const tolerance = clip.chromaKey.tolerance;
          const softness = Math.max(1, clip.chromaKey.softness);
          for (let i = 0; i < pixels.data.length; i += 4) {
            const distance = Math.sqrt(
              (pixels.data[i] - keyColor[0]) ** 2 +
                (pixels.data[i + 1] - keyColor[1]) ** 2 +
                (pixels.data[i + 2] - keyColor[2]) ** 2
            );
            if (distance <= tolerance) pixels.data[i + 3] = 0;
            else if (distance < tolerance + softness) {
              pixels.data[i + 3] = Math.round(((distance - tolerance) / softness) * pixels.data[i + 3]);
            }
          }
          bufferCtx.putImageData(pixels, 0, 0);
        }
        ctx.drawImage(buffer, -w / 2, -h / 2, w, h);
      }
    } else {
      ctx.drawImage(el, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
    }
  } catch {
    // Element not decodable yet this frame; skip.
  }
  ctx.filter = "none";
  drawColorGradingOverlay(ctx, -w / 2, -h / 2, w, h, clip.filters);
  ctx.restore();
}

export interface RenderOptions {
  drawSelectionOverlay?: { clipId: string } | null;
}

/** Render the full composited frame at `time` into the given canvas context. */
export function renderFrame(ctx: CanvasRenderingContext2D, project: Project, time: number, opts: RenderOptions = {}) {
  const { width, height } = project;
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = project.settings.backgroundColor || "#000000";
  ctx.fillRect(0, 0, width, height);

  const active = getActiveClips(project, time);

  for (const { track, clip, localTime } of active) {
    if (track.type === "video" && clip.mediaId) {
      const asset = project.media.find((m) => m.id === clip.mediaId);
      if (!asset) continue;
      const el = mediaPool.get(clip.mediaId) as HTMLVideoElement | HTMLImageElement | undefined;
      if (el) drawMediaClip(ctx, el, clip, width, height, localTime);
      if (clip.effects.length) applyPostEffects(clip.effects, { ctx, width, height, time });
    } else if ((track.type === "overlay" || track.type === "effect") && clip.mediaId) {
      const el = mediaPool.get(clip.mediaId) as HTMLVideoElement | HTMLImageElement | undefined;
      if (el) drawMediaClip(ctx, el, clip, width, height, localTime);
      if (clip.effects.length) applyPostEffects(clip.effects, { ctx, width, height, time });
    } else if (track.type === "text" && clip.text) {
      const { transform } = resolveAnimatedProps(clip, localTime);
      const withTransition = { ...transform, opacity: transform.opacity * transitionAlpha(clip, localTime) };
      drawText(ctx, clip.text.content, clip.text, width, height, withTransition, localTime, clip.duration);
    } else if (clip.sticker) {
      drawEmojiOrShape(ctx, clip, width, height, localTime);
    }
  }

  // Captions render on top of everything, independent of tracks.
  for (const cue of project.captions) {
    if (time >= cue.start && time < cue.end) {
      const y = cue.style.position === "top" ? 0.1 : cue.style.position === "middle" ? 0.5 : 0.9;
      ctx.save();
      ctx.font = `600 ${cue.style.fontSize}px "${cue.style.fontFamily}", Inter, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const cx = width / 2;
      const cy = height * y;
      const metrics = ctx.measureText(cue.text);
      if (cue.style.backgroundColor) {
        ctx.fillStyle = cue.style.backgroundColor;
        ctx.fillRect(cx - metrics.width / 2 - 14, cy - cue.style.fontSize * 0.7, metrics.width + 28, cue.style.fontSize * 1.4);
      }
      ctx.fillStyle = cue.style.color;
      ctx.fillText(cue.text, cx, cy);
      ctx.restore();
    }
  }

  if (opts.drawSelectionOverlay) {
    const found = active.find((a) => a.clip.id === opts.drawSelectionOverlay!.clipId);
    if (found) drawSelectionBox(ctx, found.clip, width, height, found.localTime);
  }

  ctx.restore();
}

function drawSelectionBox(ctx: CanvasRenderingContext2D, clip: Clip, canvasW: number, canvasH: number, localTime: number) {
  const { transform } = resolveAnimatedProps(clip, localTime);
  const cx = transform.x * canvasW;
  const cy = transform.y * canvasH;
  const size = clip.sticker ? 112 * transform.scale : 220 * transform.scale;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((transform.rotation * Math.PI) / 180);
  ctx.strokeStyle = "#6e5bff";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(-size / 2, -size / 2, size, size);
  ctx.setLineDash([]);
  ctx.fillStyle = "#6e5bff";
  const handles = [
    [-size / 2, -size / 2],
    [size / 2, -size / 2],
    [-size / 2, size / 2],
    [size / 2, size / 2],
  ];
  for (const [hx, hy] of handles) {
    ctx.beginPath();
    ctx.arc(hx, hy, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
