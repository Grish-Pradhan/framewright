import { useEffect, useRef } from "react";
import { useEditorStore } from "../store/projectStore";
import { mediaPool } from "../lib/mediaPool";
import { audioEngine } from "../lib/audioEngine";
import { getActiveClips, renderFrame } from "../lib/renderFrame";
import type { Clip, MediaAsset } from "../types";

function clipVolumeAt(clip: Clip, localTime: number): number {
  if (clip.muted) return 0;
  let v = clip.volume;
  if (clip.fadeIn > 0 && localTime < clip.fadeIn) v *= localTime / clip.fadeIn;
  const toEnd = clip.duration - localTime;
  if (clip.fadeOut > 0 && toEnd < clip.fadeOut) v *= Math.max(0, toEnd / clip.fadeOut);
  return Math.max(0, v);
}

export function usePlaybackEngine(canvasRef: React.RefObject<HTMLCanvasElement | null>) {
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);

  // Preload every media asset into the pool + audio graph as it's added.
  useEffect(() => {
    const unsub = useEditorStore.subscribe((state, prev) => {
      if (state.project?.media !== prev.project?.media) {
        state.project?.media.forEach((asset) => {
          void preload(asset);
        });
      }
    });
    const initial = useEditorStore.getState().project?.media ?? [];
    initial.forEach((asset) => void preload(asset));
    return unsub;
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function tick(ts: number) {
      if (cancelled) return;
      const state = useEditorStore.getState();
      const project = state.project;
      const canvas = canvasRef.current;

      if (project && canvas && !state.isExporting) {
        let time = state.playhead;

        if (state.isPlaying) {
          const last = lastTsRef.current ?? ts;
          const delta = (ts - last) / 1000;
          time = Math.min(project.duration, state.playhead + delta);
          lastTsRef.current = ts;
          state.setPlayhead(time);
          if (time >= project.duration) {
            state.setPlaying(false);
          }
        } else {
          lastTsRef.current = null;
        }

        syncMediaElements(project.media, getActiveClips(project, time), state.isPlaying, time);

        const ctx = canvas.getContext("2d");
        if (ctx) {
          if (canvas.width !== project.width) canvas.width = project.width;
          if (canvas.height !== project.height) canvas.height = project.height;
          renderFrame(ctx, project, time, {
            drawSelectionOverlay: selectedClipIds[0] ? { clipId: selectedClipIds[0] } : null,
          });
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    }

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvasRef, selectedClipIds]);
}

async function preload(asset: MediaAsset) {
  const el = await mediaPool.ensure(asset);
  if (asset.type === "video" || asset.type === "audio") {
    audioEngine.ensureRouted(asset.id, el as HTMLMediaElement);
  }
}

function syncMediaElements(
  media: MediaAsset[],
  active: ReturnType<typeof getActiveClips>,
  isPlaying: boolean,
  _globalTime: number
) {
  const activeMediaClipIds = new Set(active.filter((a) => a.clip.mediaId).map((a) => a.clip.id));

  for (const asset of media) {
    if (asset.type === "image" || asset.type === "gif") continue;
    const el = mediaPool.get(asset.id) as HTMLMediaElement | undefined;
    if (!el) continue;

    const activeEntry = active.find((a) => a.clip.mediaId === asset.id);
    if (!activeEntry) {
      if (!el.paused) el.pause();
      continue;
    }

    const { clip, localTime } = activeEntry;
    const targetSourceTime = clip.sourceStart + localTime * clip.speed;
    if (Math.abs(el.currentTime - targetSourceTime) > 0.25) {
      try {
        el.currentTime = targetSourceTime;
      } catch {
        // ignore seek errors on unready media
      }
    }
    if (el.playbackRate !== clip.speed) el.playbackRate = clip.speed;

    audioEngine.setGain(asset.id, activeEntry.track.muted ? 0 : clipVolumeAt(clip, localTime));

    if (isPlaying && activeMediaClipIds.has(clip.id)) {
      if (el.paused) void el.play().catch(() => undefined);
    } else if (!el.paused) {
      el.pause();
    }
  }
}
