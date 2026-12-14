import { create, useStore } from "zustand";
import { immer } from "zustand/middleware/immer";
import { temporal, type TemporalState } from "zundo";
import type {
  CaptionCue,
  Clip,
  EffectInstance,
  FilterPreset,
  Keyframe,
  MediaAsset,
  MediaType,
  Project,
  Track,
  TrackType,
} from "../types";
import { DEFAULT_FILTERS, DEFAULT_TRANSFORM, DEFAULT_TEXT_STYLE } from "../types";
import { newId } from "../lib/id";
import { createNewProject } from "../lib/newProject";
import { generateVideoThumbnail, generateImageThumbnail } from "../lib/thumbnail";
import { generateWaveform, probeAudioDuration } from "../lib/waveform";
import { putBlob, deleteBlob, saveProject as persistProject } from "../lib/db";
import { applyPreset } from "../lib/filters";

export type LeftTab = "media" | "audio" | "text" | "captions" | "stickers" | "effects" | "transitions";

export interface UiError {
  id: string;
  message: string;
}

interface EditorState {
  project: Project | null;
  selectedClipIds: string[];
  playhead: number;
  isPlaying: boolean;
  zoom: number; // px per second
  activeLeftTab: LeftTab;
  errors: UiError[];
  isImporting: boolean;
  exportOpen: boolean;
  isExporting: boolean;
  setIsExporting: (v: boolean) => void;

  // lifecycle
  newProject: () => void;
  openProject: (p: Project) => void;
  renameProject: (name: string) => void;
  setAspectRatio: (ratio: Project["settings"]["aspectRatio"]) => void;
  persist: () => Promise<void>;
  pushError: (message: string) => void;
  dismissError: (id: string) => void;

  // media
  importFiles: (files: FileList | File[]) => Promise<void>;
  deleteMedia: (id: string) => void;
  renameMedia: (id: string, name: string) => void;

  // tracks
  addTrack: (type: TrackType) => string;
  removeTrack: (id: string) => void;
  renameTrack: (id: string, name: string) => void;
  toggleTrackProp: (id: string, prop: "locked" | "hidden" | "muted") => void;

  // clips
  addMediaClipToTrack: (mediaId: string, trackId: string, start: number) => string | null;
  addTextClip: (trackId: string, start: number) => string;
  addCaptionCue: (start: number, end: number, text: string) => string;
  addStickerClip: (trackId: string, start: number, sticker: Clip["sticker"]) => string;
  updateClip: (clipId: string, patch: Partial<Clip>) => void;
  moveClip: (clipId: string, trackId: string, newStart: number) => void;
  trimClipStart: (clipId: string, newStart: number) => void;
  trimClipEnd: (clipId: string, newEnd: number) => void;
  splitClipAt: (clipId: string, atTime: number) => void;
  deleteClip: (clipId: string) => void;
  duplicateClip: (clipId: string) => void;
  setFilterPreset: (clipId: string, preset: FilterPreset) => void;
  addEffect: (clipId: string, effect: EffectInstance) => void;
  removeEffect: (clipId: string, effectId: string) => void;
  updateEffect: (clipId: string, effectId: string, patch: Partial<EffectInstance>) => void;
  addKeyframeAt: (clipId: string, localTime: number, properties: Keyframe["properties"]) => void;
  updateKeyframe: (clipId: string, keyframeId: string, patch: Partial<Keyframe>) => void;
  deleteKeyframe: (clipId: string, keyframeId: string) => void;

  // captions bulk
  setCaptions: (cues: CaptionCue[]) => void;
  updateCaption: (id: string, patch: Partial<CaptionCue>) => void;
  deleteCaption: (id: string) => void;

  // selection / playback
  setSelection: (ids: string[]) => void;
  setPlayhead: (t: number) => void;
  setZoom: (z: number) => void;
  setPlaying: (p: boolean) => void;
  setActiveLeftTab: (tab: LeftTab) => void;
  setExportOpen: (open: boolean) => void;

  recomputeDuration: () => void;
}

function findTrackAndClip(project: Project, clipId: string): { track: Track; clip: Clip } | null {
  for (const track of project.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { track, clip };
  }
  return null;
}

function computeDuration(project: Project): number {
  let max = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      max = Math.max(max, clip.start + clip.duration);
    }
  }
  for (const cue of project.captions) {
    max = Math.max(max, cue.end);
  }
  return max;
}

function createBaseClip(overrides: Partial<Clip> & Pick<Clip, "trackId" | "start" | "duration">): Clip {
  return {
    id: newId(),
    sourceStart: 0,
    sourceEnd: overrides.duration,
    speed: 1,
    transform: { ...DEFAULT_TRANSFORM },
    crop: { enabled: false, aspect: "free", x: 0, y: 0, width: 1, height: 1 },
    chromaKey: { enabled: false, color: "#00ff00", tolerance: 90, softness: 30 },
    mask: { enabled: false, shape: "rectangle", x: 0, y: 0, width: 1, height: 1 },
    flipH: false,
    flipV: false,
    filters: { ...DEFAULT_FILTERS },
    filterPreset: "none",
    effects: [],
    keyframes: [],
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    muted: false,
    transitionIn: { kind: "none", duration: 0.5 },
    transitionOut: { kind: "none", duration: 0.5 },
    ...overrides,
  };
}

export const useEditorStore = create<EditorState>()(
  temporal(
    immer((set, get) => ({
      project: null,
      selectedClipIds: [],
      playhead: 0,
      isPlaying: false,
      zoom: 80,
      activeLeftTab: "media",
      errors: [],
      isImporting: false,
      exportOpen: false,
      isExporting: false,
      setIsExporting: (v) => {
        set((s) => {
          s.isExporting = v;
        });
      },

      newProject: () => {
        set((s) => {
          s.project = createNewProject();
          s.selectedClipIds = [];
          s.playhead = 0;
        });
      },

      openProject: (p) => {
        set((s) => {
          s.project = p;
          s.selectedClipIds = [];
          s.playhead = 0;
        });
      },

      renameProject: (name) => {
        set((s) => {
          if (s.project) s.project.name = name;
        });
      },

      setAspectRatio: (ratio) => {
        set((s) => {
          if (!s.project) return;
          s.project.settings.aspectRatio = ratio;
          const dims: Record<string, [number, number]> = {
            "16:9": [1920, 1080],
            "9:16": [1080, 1920],
            "1:1": [1080, 1080],
            "4:5": [1080, 1350],
          };
          const [w, h] = dims[ratio];
          s.project.width = w;
          s.project.height = h;
        });
      },

      persist: async () => {
        const project = get().project;
        if (!project) return;
        try {
          await persistProject({ ...project, updatedAt: Date.now() });
        } catch (err) {
          get().pushError("Couldn't save your project locally. Your browser storage may be full.");
        }
      },

      pushError: (message) => {
        set((s) => {
          s.errors.push({ id: newId(), message });
        });
      },
      dismissError: (id) => {
        set((s) => {
          s.errors = s.errors.filter((e) => e.id !== id);
        });
      },

      importFiles: async (files) => {
        const list = Array.from(files);
        set((s) => {
          s.isImporting = true;
        });
        for (const file of list) {
          try {
            const type = classifyFile(file);
            if (!type) {
              get().pushError(`"${file.name}" isn't a supported media format.`);
              continue;
            }
            const blobKey = newId();
            await putBlob(blobKey, file);

            let asset: MediaAsset;
            if (type === "video") {
              const meta = await generateVideoThumbnail(file);
              let waveform: number[] | undefined;
              try {
                waveform = await generateWaveform(file);
              } catch {
                waveform = undefined;
              }
              asset = {
                id: newId(),
                name: file.name,
                type,
                mimeType: file.type,
                blobKey,
                duration: meta.duration,
                width: meta.width,
                height: meta.height,
                thumbnail: meta.thumbnail,
                waveform,
                createdAt: Date.now(),
              };
            } else if (type === "image" || type === "gif") {
              const meta = await generateImageThumbnail(file);
              asset = {
                id: newId(),
                name: file.name,
                type,
                mimeType: file.type,
                blobKey,
                duration: 5,
                width: meta.width,
                height: meta.height,
                thumbnail: meta.thumbnail,
                createdAt: Date.now(),
              };
            } else {
              const duration = await probeAudioDuration(file);
              let waveform: number[] | undefined;
              try {
                waveform = await generateWaveform(file);
              } catch {
                waveform = undefined;
              }
              asset = {
                id: newId(),
                name: file.name,
                type: "audio",
                mimeType: file.type,
                blobKey,
                duration,
                waveform,
                createdAt: Date.now(),
              };
            }

            set((s) => {
              s.project?.media.push(asset);
            });
          } catch (err) {
            get().pushError(
              `Couldn't import "${file.name}". ${err instanceof Error ? err.message : "It may be corrupted or unsupported."}`
            );
          }
        }
        set((s) => {
          s.isImporting = false;
        });
      },

      deleteMedia: (id) => {
        const project = get().project;
        if (!project) return;
        const asset = project.media.find((m) => m.id === id);
        set((s) => {
          if (!s.project) return;
          s.project.media = s.project.media.filter((m) => m.id !== id);
          for (const track of s.project.tracks) {
            track.clips = track.clips.filter((c) => c.mediaId !== id);
          }
        });
        if (asset) void deleteBlob(asset.blobKey);
      },

      renameMedia: (id, name) => {
        set((s) => {
          const asset = s.project?.media.find((m) => m.id === id);
          if (asset) asset.name = name;
        });
      },

      addTrack: (type) => {
        const id = newId();
        set((s) => {
          if (!s.project) return;
          const names: Record<TrackType, string> = {
            video: "Video",
            audio: "Audio",
            text: "Text",
            caption: "Captions",
            effect: "Effects",
            overlay: "Overlay",
          };
          const count = s.project.tracks.filter((t) => t.type === type).length + 1;
          s.project.tracks.push({
            id,
            type,
            name: `${names[type]} ${count}`,
            clips: [],
            locked: false,
            hidden: false,
            muted: false,
            height: type === "video" ? 64 : 44,
          });
        });
        return id;
      },

      removeTrack: (id) => {
        set((s) => {
          if (!s.project) return;
          s.project.tracks = s.project.tracks.filter((t) => t.id !== id);
        });
      },

      toggleTrackProp: (id, prop) => {
        set((s) => {
          const track = s.project?.tracks.find((t) => t.id === id);
          if (track) track[prop] = !track[prop];
        });
      },

      renameTrack: (id, name) => {
        set((s) => {
          const track = s.project?.tracks.find((t) => t.id === id);
          if (track) track.name = name || track.name;
        });
      },

      addMediaClipToTrack: (mediaId, trackId, start) => {
        const project = get().project;
        if (!project) return null;
        const media = project.media.find((m) => m.id === mediaId);
        if (!media) return null;
        const duration = media.type === "image" ? 5 : media.duration;
        const clip = createBaseClip({
          trackId,
          start: Math.max(0, start),
          duration,
          mediaId,
          sourceEnd: duration,
          volume: media.type === "video" || media.type === "audio" ? 1 : 1,
          label: media.name,
        });
        set((s) => {
          const track = s.project?.tracks.find((t) => t.id === trackId);
          track?.clips.push(clip);
          if (s.project) s.project.duration = computeDuration(s.project);
        });
        return clip.id;
      },

      addTextClip: (trackId, start) => {
        const clip = createBaseClip({
          trackId,
          start,
          duration: 4,
          text: { ...DEFAULT_TEXT_STYLE },
          label: "Text",
        });
        set((s) => {
          const track = s.project?.tracks.find((t) => t.id === trackId);
          track?.clips.push(clip);
          if (s.project) s.project.duration = computeDuration(s.project);
        });
        return clip.id;
      },

      addStickerClip: (trackId, start, sticker) => {
        const clip = createBaseClip({
          trackId,
          start,
          duration: 4,
          sticker,
          label: "Sticker",
        });
        set((s) => {
          const track = s.project?.tracks.find((t) => t.id === trackId);
          track?.clips.push(clip);
          if (s.project) s.project.duration = computeDuration(s.project);
        });
        return clip.id;
      },

      addCaptionCue: (start, end, text) => {
        const id = newId();
        set((s) => {
          s.project?.captions.push({
            id,
            start,
            end,
            text,
            style: { fontFamily: "Inter", fontSize: 32, color: "#ffffff", backgroundColor: "rgba(0,0,0,0.6)", position: "bottom" },
          });
          if (s.project) s.project.duration = computeDuration(s.project);
        });
        return id;
      },

      updateClip: (clipId, patch) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (found && !found.track.locked) {
            Object.assign(found.clip, patch);
            if (patch.transform && found.clip.keyframes.length > 0) {
              const localTime = Math.min(found.clip.duration, Math.max(0, s.playhead - found.clip.start));
              const properties = {
                x: found.clip.transform.x,
                y: found.clip.transform.y,
                scale: found.clip.transform.scale,
                rotation: found.clip.transform.rotation,
                opacity: found.clip.transform.opacity,
              };
              const existing = found.clip.keyframes.find((keyframe) => Math.abs(keyframe.time - localTime) < 0.05);
              if (existing) existing.properties = { ...existing.properties, ...properties };
              else found.clip.keyframes.push({ id: newId(), time: localTime, properties, easing: "linear" });
            }
          }
          s.project.duration = computeDuration(s.project);
        });
      },

      moveClip: (clipId, trackId, newStart) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (!found) return;
          const { track: fromTrack, clip } = found;
          if (fromTrack.locked) return;
          clip.start = Math.max(0, newStart);
          if (fromTrack.id !== trackId) {
            fromTrack.clips = fromTrack.clips.filter((c) => c.id !== clipId);
            const toTrack = s.project.tracks.find((t) => t.id === trackId);
            toTrack?.clips.push(clip);
            clip.trackId = trackId;
          }
          s.project.duration = computeDuration(s.project);
        });
      },

      trimClipStart: (clipId, newStart) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (!found) return;
          const { clip } = found;
          if (found.track.locked) return;
          const delta = newStart - clip.start;
          const minDuration = 0.1;
          if (clip.duration - delta < minDuration) return;
          clip.start = newStart;
          clip.duration -= delta;
          clip.sourceStart += delta * clip.speed;
          s.project.duration = computeDuration(s.project);
        });
      },

      trimClipEnd: (clipId, newEnd) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (!found) return;
          const { clip } = found;
          if (found.track.locked) return;
          const newDuration = newEnd - clip.start;
          if (newDuration < 0.1) return;
          const delta = newDuration - clip.duration;
          clip.duration = newDuration;
          clip.sourceEnd += delta * clip.speed;
          s.project.duration = computeDuration(s.project);
        });
      },

      splitClipAt: (clipId, atTime) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (!found) return;
          const { track, clip } = found;
          const localTime = atTime - clip.start;
          if (localTime <= 0.05 || localTime >= clip.duration - 0.05) return;

          const secondClip: Clip = JSON.parse(JSON.stringify(clip));
          secondClip.id = newId();
          secondClip.start = atTime;
          secondClip.duration = clip.duration - localTime;
          secondClip.sourceStart = clip.sourceStart + localTime * clip.speed;
          secondClip.keyframes = clip.keyframes
            .filter((k) => k.time >= localTime)
            .map((k) => ({ ...k, time: k.time - localTime }));

          clip.duration = localTime;
          clip.sourceEnd = clip.sourceStart + localTime * clip.speed;
          clip.keyframes = clip.keyframes.filter((k) => k.time <= localTime);

          track.clips.push(secondClip);
        });
      },

      deleteClip: (clipId) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (found?.track.locked) return;
          for (const track of s.project.tracks) {
            track.clips = track.clips.filter((c) => c.id !== clipId);
          }
          s.selectedClipIds = s.selectedClipIds.filter((id) => id !== clipId);
          s.project.duration = computeDuration(s.project);
        });
      },

      duplicateClip: (clipId) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (!found) return;
          if (found.track.locked) return;
          const copy: Clip = JSON.parse(JSON.stringify(found.clip));
          copy.id = newId();
          copy.start = found.clip.start + found.clip.duration + 0.1;
          found.track.clips.push(copy);
          s.project.duration = computeDuration(s.project);
        });
      },

      setFilterPreset: (clipId, preset) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (!found) return;
          if (found.track.locked) return;
          found.clip.filterPreset = preset;
          found.clip.filters = applyPreset(DEFAULT_FILTERS, preset);
        });
      },

      addEffect: (clipId, effect) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (found?.track.locked) return;
          found?.clip.effects.push(effect);
        });
      },
      removeEffect: (clipId, effectId) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (found && !found.track.locked) found.clip.effects = found.clip.effects.filter((e) => e.id !== effectId);
        });
      },
      updateEffect: (clipId, effectId, patch) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (found?.track.locked) return;
          const fx = found?.clip.effects.find((e) => e.id === effectId);
          if (fx) Object.assign(fx, patch);
        });
      },

      addKeyframeAt: (clipId, localTime, properties) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (!found) return;
          if (found.track.locked) return;
          const existing = found.clip.keyframes.find((k) => Math.abs(k.time - localTime) < 0.05);
          if (existing) {
            existing.properties = { ...existing.properties, ...properties };
          } else {
            found.clip.keyframes.push({ id: newId(), time: localTime, properties, easing: "linear" });
          }
        });
      },
      updateKeyframe: (clipId, keyframeId, patch) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          const kf = found?.clip.keyframes.find((k) => k.id === keyframeId);
          if (found?.track.locked) return;
          if (kf) Object.assign(kf, patch);
        });
      },
      deleteKeyframe: (clipId, keyframeId) => {
        set((s) => {
          if (!s.project) return;
          const found = findTrackAndClip(s.project, clipId);
          if (found?.track.locked) return;
          if (found) found.clip.keyframes = found.clip.keyframes.filter((k) => k.id !== keyframeId);
        });
      },

      setCaptions: (cues) => {
        set((s) => {
          if (s.project) {
            s.project.captions = cues;
            s.project.duration = computeDuration(s.project);
          }
        });
      },
      updateCaption: (id, patch) => {
        set((s) => {
          const cue = s.project?.captions.find((c) => c.id === id);
          if (cue) Object.assign(cue, patch);
        });
      },
      deleteCaption: (id) => {
        set((s) => {
          if (!s.project) return;
          s.project.captions = s.project.captions.filter((c) => c.id !== id);
        });
      },

      setSelection: (ids) => {
        set((s) => {
          s.selectedClipIds = ids;
        });
      },
      setPlayhead: (t) => {
        set((s) => {
          s.playhead = Math.max(0, t);
        });
      },
      setZoom: (z) => {
        set((s) => {
          s.zoom = Math.min(400, Math.max(10, z));
        });
      },
      setPlaying: (p) => {
        set((s) => {
          s.isPlaying = p;
        });
      },
      setActiveLeftTab: (tab) => {
        set((s) => {
          s.activeLeftTab = tab;
        });
      },
      setExportOpen: (open) => {
        set((s) => {
          s.exportOpen = open;
        });
      },

      recomputeDuration: () => {
        set((s) => {
          if (s.project) s.project.duration = computeDuration(s.project);
        });
      },
    })),
    {
      partialize: (state) => ({ project: state.project }),
      limit: 100,
    }
  )
);

function classifyFile(file: File): MediaType | null {
  if (file.type.startsWith("video/")) return "video";
  if (file.type === "image/gif") return "gif";
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("audio/")) return "audio";
  return null;
}

export function useTemporalStore<T>(selector: (state: TemporalState<{ project: Project | null }>) => T): T {
  return useStore(useEditorStore.temporal, selector);
}

/** Vanilla (non-hook) access to the undo/redo store, for use outside React render, e.g. keyboard shortcuts. */
export const temporalStore = useEditorStore.temporal;
