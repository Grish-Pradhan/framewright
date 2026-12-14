// ---------------------------------------------------------------------------
// Framewright — core data model
// Everything here is plain, JSON-serializable data so it can be persisted to
// IndexedDB and pushed onto the undo/redo history stack without special
// serialization logic.
// ---------------------------------------------------------------------------

export type MediaType = "video" | "image" | "audio" | "gif";

export interface MediaAsset {
  id: string;
  name: string;
  type: MediaType;
  mimeType: string;
  /** Key into the `blobs` object store in IndexedDB. */
  blobKey: string;
  duration: number; // seconds, 0 for images
  width?: number;
  height?: number;
  thumbnail?: string; // data URL
  waveform?: number[]; // normalized peaks, audio/video-with-audio only
  createdAt: number;
}

export type TrackType = "video" | "audio" | "text" | "caption" | "effect" | "overlay";

export interface Keyframe {
  id: string;
  time: number; // seconds, relative to clip start
  properties: Partial<{
    x: number;
    y: number;
    scale: number;
    rotation: number;
    opacity: number;
    volume: number;
  }>;
  easing: "linear" | "easeIn" | "easeOut" | "easeInOut";
}

export type EffectKind =
  | "blur"
  | "glow"
  | "shake"
  | "zoom"
  | "rgbSplit"
  | "vhs"
  | "filmGrain"
  | "glitch"
  | "motionBlur"
  | "flash"
  | "noise";

export interface EffectInstance {
  id: string;
  kind: EffectKind;
  intensity: number; // 0-100
  params?: Record<string, number>;
}

export interface FilterSettings {
  brightness: number; // -100..100
  contrast: number; // -100..100
  saturation: number; // -100..100
  exposure: number; // -100..100
  temperature: number; // -100..100 (cool..warm)
  tint: number; // -100..100 (green..magenta)
  blur: number; // 0..20 px
  sharpen: number; // 0..100 (approximated)
  grayscale: number; // 0..100
  sepia: number; // 0..100
  vignette: number; // 0..100
}

export const DEFAULT_FILTERS: FilterSettings = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  exposure: 0,
  temperature: 0,
  tint: 0,
  blur: 0,
  sharpen: 0,
  grayscale: 0,
  sepia: 0,
  vignette: 0,
};

export type FilterPreset =
  | "none"
  | "cinematic"
  | "vintage"
  | "warm"
  | "cool"
  | "blackAndWhite"
  | "dramatic";

export type TransitionKind =
  | "none"
  | "fade"
  | "dissolve"
  | "slide"
  | "wipe"
  | "zoom"
  | "push"
  | "blur"
  | "spin";

export interface Transition {
  kind: TransitionKind;
  duration: number; // seconds
}

export type TextAnimationKind = "none" | "fade" | "slide" | "slideUp" | "slideDown" | "pop" | "zoom" | "rotate" | "flip" | "blur" | "typewriter" | "bounce";

export interface TextStyle {
  content: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: "left" | "center" | "right";
  letterSpacing: number;
  lineHeight: number;
  backgroundColor: string | null;
  outlineColor: string | null;
  outlineWidth: number;
  shadow: boolean;
  animationIn: TextAnimationKind;
  animationOut: TextAnimationKind;
}

export const DEFAULT_TEXT_STYLE: TextStyle = {
  content: "Your text here",
  fontFamily: "Inter",
  fontSize: 48,
  color: "#ffffff",
  bold: false,
  italic: false,
  underline: false,
  align: "center",
  letterSpacing: 0,
  lineHeight: 1.2,
  backgroundColor: null,
  outlineColor: null,
  outlineWidth: 0,
  shadow: false,
  animationIn: "fade",
  animationOut: "none",
};

export interface CaptionCue {
  id: string;
  start: number; // absolute seconds on the project timeline
  end: number;
  text: string;
  style: Pick<TextStyle, "fontFamily" | "fontSize" | "color" | "backgroundColor"> & {
    position: "bottom" | "top" | "middle";
  };
}

export type StickerKind = "emoji" | "shape" | "image";

export interface StickerData {
  kind: StickerKind;
  value: string; // emoji char, shape id, or mediaId for images
  color?: string;
}

export interface Transform {
  x: number; // 0-1, normalized to canvas width, center-based
  y: number; // 0-1, normalized to canvas height, center-based
  scale: number; // 1 = 100%
  rotation: number; // degrees
  opacity: number; // 0-1
}

export const DEFAULT_TRANSFORM: Transform = {
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
  opacity: 1,
};

export interface CropSettings {
  enabled: boolean;
  aspect: "free" | "16:9" | "9:16" | "1:1" | "4:5";
  x: number; // 0-1
  y: number; // 0-1
  width: number; // 0-1
  height: number; // 0-1
}

export interface ChromaKeySettings {
  enabled: boolean;
  color: string;
  tolerance: number; // 0-255
  softness: number; // 0-255
}

export interface MaskSettings {
  enabled: boolean;
  shape: "rectangle" | "circle";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Clip {
  id: string;
  trackId: string;
  mediaId?: string; // undefined for pure text/effect/caption clips
  start: number; // seconds, position on the global timeline
  duration: number; // seconds, on the timeline (post speed-adjustment)
  sourceStart: number; // seconds into the source media
  sourceEnd: number; // seconds into the source media
  speed: number; // playback rate multiplier
  transform: Transform;
  crop: CropSettings;
  chromaKey?: ChromaKeySettings;
  mask?: MaskSettings;
  flipH: boolean;
  flipV: boolean;
  filters: FilterSettings;
  filterPreset: FilterPreset;
  effects: EffectInstance[];
  keyframes: Keyframe[];
  volume: number; // 0-2, audio/video clips
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  muted: boolean;
  transitionIn: Transition;
  transitionOut: Transition;
  text?: TextStyle;
  sticker?: StickerData;
  label?: string;
}

export interface Track {
  id: string;
  type: TrackType;
  name: string;
  clips: Clip[];
  locked: boolean;
  hidden: boolean;
  muted: boolean;
  height: number;
}

export interface ProjectSettings {
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:5";
  backgroundColor: string;
}

export interface Project {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number; // derived, seconds
  media: MediaAsset[];
  tracks: Track[];
  captions: CaptionCue[];
  settings: ProjectSettings;
  createdAt: number;
  updatedAt: number;
}

export type ExportFormat = "mp4" | "webm";
export type ExportResolution = "480p" | "720p" | "1080p" | "1440p" | "4k";
export type ExportQuality = "low" | "medium" | "high" | "custom";

export interface ExportOptions {
  resolution: ExportResolution;
  fps: 24 | 30 | 60;
  format: ExportFormat;
  quality: ExportQuality;
  customBitrateKbps?: number;
}

export const RESOLUTION_HEIGHTS: Record<ExportResolution, number> = {
  "480p": 480,
  "720p": 720,
  "1080p": 1080,
  "1440p": 1440,
  "4k": 2160,
};
