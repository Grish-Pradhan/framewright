import type { CropSettings } from "../types";

const ASPECT_RATIOS: Record<Exclude<CropSettings["aspect"], "free">, number> = {
  "16:9": 16 / 9,
  "9:16": 9 / 16,
  "1:1": 1,
  "4:5": 4 / 5,
};

/** Given a source media's natural pixel dimensions and a target aspect ratio, return the
 *  largest centered crop rectangle (as 0-1 fractions of the source) that matches it. */
export function computeCenteredCrop(
  sourceWidth: number,
  sourceHeight: number,
  aspect: CropSettings["aspect"]
): Pick<CropSettings, "x" | "y" | "width" | "height"> {
  if (aspect === "free" || !sourceWidth || !sourceHeight) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const targetRatio = ASPECT_RATIOS[aspect];
  const sourceRatio = sourceWidth / sourceHeight;

  let width: number;
  let height: number;
  if (targetRatio > sourceRatio) {
    // Target is wider than the source — crop full width, reduce height.
    width = sourceWidth;
    height = width / targetRatio;
  } else {
    height = sourceHeight;
    width = height * targetRatio;
  }

  return {
    x: (sourceWidth - width) / 2 / sourceWidth,
    y: (sourceHeight - height) / 2 / sourceHeight,
    width: width / sourceWidth,
    height: height / sourceHeight,
  };
}
