import type { TextAnimationKind } from "../types";

export interface AnimResult {
  opacity: number;
  offsetX: number;
  offsetY: number;
  scale: number;
  scaleX: number;
  rotation: number;
  blur: number;
  visibleChars: number; // for typewriter, -1 = all
}

const ANIM_DURATION = 0.45;

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export function computeTextAnimation(
  animationIn: TextAnimationKind,
  animationOut: TextAnimationKind,
  localTime: number,
  clipDuration: number,
  textLength: number
): AnimResult {
  const base: AnimResult = { opacity: 1, offsetX: 0, offsetY: 0, scale: 1, scaleX: 1, rotation: 0, blur: 0, visibleChars: -1 };
  const tIn = Math.min(1, Math.max(0, localTime / ANIM_DURATION));
  const timeToEnd = clipDuration - localTime;
  const tOut = Math.min(1, Math.max(0, timeToEnd / ANIM_DURATION));

  function apply(kind: TextAnimationKind, progress: number, phase: "in" | "out") {
    const entering = phase === "in";
    switch (kind) {
      case "fade":
        base.opacity *= progress;
        break;
      case "slide":
      case "slideUp":
      case "slideDown": {
        const distance = 40 * (1 - progress);
        base.opacity *= progress;
        base.offsetY += kind === "slideUp" ? (entering ? distance : -distance) : kind === "slideDown" ? (entering ? -distance : distance) : entering ? distance : -distance;
        break;
      }
      case "pop":
        base.opacity *= progress;
        base.scale *= entering ? 0.6 + 0.4 * easeOutBack(progress) : 1 - 0.4 * (1 - progress);
        break;
      case "zoom":
        base.opacity *= progress;
        base.scale *= entering ? 1.6 - 0.6 * progress : 1 + 0.6 * (1 - progress);
        break;
      case "rotate":
        base.opacity *= progress;
        base.rotation += entering ? (1 - progress) * -12 : (1 - progress) * 12;
        break;
      case "flip":
        base.opacity *= progress;
        base.scaleX *= entering ? 0.1 + 0.9 * progress : 1 - 0.9 * (1 - progress);
        break;
      case "blur":
        base.opacity *= progress;
        base.blur = Math.max(base.blur, 12 * (1 - progress));
        break;
      case "bounce":
        base.opacity *= progress;
        if (entering) base.offsetY += (1 - easeOutBack(progress)) * -30;
        break;
      case "typewriter":
        if (entering) base.visibleChars = Math.min(textLength, Math.floor(localTime * Math.max(6, textLength / 1.2)));
        base.opacity *= progress;
        break;
      default:
        break;
    }
  }

  apply(animationIn, tIn, "in");
  apply(animationOut, tOut, "out");
  return base;
}
