import { DEFAULT_FILTERS, type FilterPreset, type FilterSettings } from "../types";

export const FILTER_PRESETS: Record<FilterPreset, Partial<FilterSettings>> = {
  none: {},
  cinematic: { contrast: 20, saturation: -10, temperature: 8, vignette: 30 },
  vintage: { saturation: -30, sepia: 35, contrast: -5, vignette: 20 },
  warm: { temperature: 30, tint: 5, saturation: 10 },
  cool: { temperature: -30, tint: -5, saturation: 5 },
  blackAndWhite: { grayscale: 100, contrast: 10 },
  dramatic: { contrast: 40, saturation: -15, vignette: 45, exposure: -5 },
};

export function applyPreset(base: FilterSettings, preset: FilterPreset): FilterSettings {
  return { ...DEFAULT_FILTERS, ...base, ...FILTER_PRESETS[preset] };
}

/** Build a CSS `filter` string covering everything CSS filters can express.
 *  Vignette and fine-grained temperature/tint are handled separately on canvas
 *  because CSS filters can't express them directly. */
export function buildCssFilter(f: FilterSettings): string {
  const parts: string[] = [];
  const brightness = 1 + f.brightness / 100 + f.exposure / 150;
  parts.push(`brightness(${Math.max(0, brightness)})`);
  parts.push(`contrast(${Math.max(0, 1 + f.contrast / 100)})`);
  parts.push(`saturate(${Math.max(0, 1 + f.saturation / 100)})`);
  if (f.grayscale > 0) parts.push(`grayscale(${f.grayscale}%)`);
  if (f.sepia > 0) parts.push(`sepia(${f.sepia}%)`);
  if (f.blur > 0) parts.push(`blur(${f.blur}px)`);
  // Sharpen has no native CSS filter equivalent; approximated via contrast bump.
  if (f.sharpen > 0) parts.push(`contrast(${1 + f.sharpen / 200})`);
  return parts.join(" ");
}

/** Draw a temperature/tint color overlay + vignette onto a canvas context, after the
 *  main image has already been drawn with the CSS filter applied. */
export function drawColorGradingOverlay(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  f: FilterSettings
): void {
  if (f.temperature !== 0 || f.tint !== 0) {
    ctx.save();
    ctx.globalCompositeOperation = "overlay";
    const warmth = f.temperature / 100; // -1..1
    const tint = f.tint / 100; // -1..1
    const r = warmth > 0 ? 255 : 255 + warmth * 120;
    const b = warmth < 0 ? 255 : 255 - warmth * 120;
    const g = 255 - Math.abs(tint) * 60;
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${Math.min(0.35, Math.abs(warmth) * 0.3 + Math.abs(tint) * 0.15)})`;
    ctx.fillRect(x, y, width, height);
    ctx.restore();
  }

  if (f.vignette > 0) {
    ctx.save();
    const strength = f.vignette / 100;
    const cx = x + width / 2;
    const cy = y + height / 2;
    const gradient = ctx.createRadialGradient(
      cx,
      cy,
      Math.min(width, height) * 0.3,
      cx,
      cy,
      Math.max(width, height) * 0.7
    );
    gradient.addColorStop(0, "rgba(0,0,0,0)");
    gradient.addColorStop(1, `rgba(0,0,0,${strength * 0.8})`);
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, width, height);
    ctx.restore();
  }
}
