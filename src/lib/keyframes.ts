import type { Clip, Keyframe, Transform } from "../types";

function ease(t: number, kind: Keyframe["easing"]): number {
  switch (kind) {
    case "easeIn":
      return t * t;
    case "easeOut":
      return 1 - (1 - t) * (1 - t);
    case "easeInOut":
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    default:
      return t;
  }
}

/** Resolve a clip's effective transform (+volume) at a given local time (seconds since clip start),
 *  by interpolating between surrounding keyframes. Falls back to the clip's base transform when
 *  there are no keyframes for a given property. */
export function resolveAnimatedProps(
  clip: Clip,
  localTime: number
): { transform: Transform; volume: number } {
  const transform: Transform = { ...clip.transform };
  let volume = clip.volume;

  if (!clip.keyframes || clip.keyframes.length === 0) {
    return { transform, volume };
  }

  const sorted = [...clip.keyframes].sort((a, b) => a.time - b.time);

  const props: Array<keyof Keyframe["properties"]> = ["x", "y", "scale", "rotation", "opacity", "volume"];

  for (const prop of props) {
    const withProp = sorted.filter((k) => k.properties[prop] !== undefined);
    if (withProp.length === 0) continue;

    let before = withProp[0];
    let after = withProp[withProp.length - 1];
    for (let i = 0; i < withProp.length; i++) {
      if (withProp[i].time <= localTime) before = withProp[i];
      if (withProp[i].time >= localTime) {
        after = withProp[i];
        break;
      }
    }

    const beforeVal = before.properties[prop]!;
    const afterVal = after.properties[prop]!;
    let value: number;
    if (before === after || after.time === before.time) {
      value = beforeVal;
    } else {
      const t = Math.min(1, Math.max(0, (localTime - before.time) / (after.time - before.time)));
      const eased = ease(t, after.easing);
      value = beforeVal + (afterVal - beforeVal) * eased;
    }

    if (prop === "volume") volume = value;
    else (transform as unknown as Record<string, number>)[prop] = value;
  }

  return { transform, volume };
}
