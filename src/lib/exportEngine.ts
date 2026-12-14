import type { ExportOptions, MediaAsset, Project } from "../types";
import { RESOLUTION_HEIGHTS } from "../types";
import { mediaPool } from "./mediaPool";
import { audioEngine } from "./audioEngine";
import { getActiveClips, renderFrame } from "./renderFrame";
import { transcodeToMp4 } from "./ffmpeg";

export interface ExportProgress {
  phase: "preparing" | "rendering" | "encoding" | "done" | "error";
  progress: number; // 0-1
  message: string;
}

const QUALITY_BITRATE: Record<string, number> = {
  low: 1_500_000,
  medium: 4_000_000,
  high: 9_000_000,
};

function scaledDimensions(project: Project, resolution: ExportOptions["resolution"]) {
  const targetHeight = RESOLUTION_HEIGHTS[resolution];
  const aspect = project.width / project.height;
  const height = targetHeight % 2 === 0 ? targetHeight : targetHeight + 1;
  let width = Math.round(height * aspect);
  if (width % 2 !== 0) width += 1;
  return { width, height };
}

function clipVolumeAt(clip: ReturnType<typeof getActiveClips>[number]["clip"], localTime: number): number {
  if (clip.muted) return 0;
  let v = clip.volume;
  if (clip.fadeIn > 0 && localTime < clip.fadeIn) v *= localTime / clip.fadeIn;
  const toEnd = clip.duration - localTime;
  if (clip.fadeOut > 0 && toEnd < clip.fadeOut) v *= Math.max(0, toEnd / clip.fadeOut);
  return Math.max(0, v);
}

export async function exportVideo(
  project: Project,
  options: ExportOptions,
  onProgress: (p: ExportProgress) => void
): Promise<Blob> {
  onProgress({ phase: "preparing", progress: 0, message: "Loading media…" });

  await Promise.all(project.media.map((asset) => mediaPool.ensure(asset)));
  for (const asset of project.media) {
    if (asset.type === "video" || asset.type === "audio") {
      const el = mediaPool.get(asset.id) as HTMLMediaElement;
      audioEngine.ensureRouted(asset.id, el);
    }
  }

  const { width, height } = scaledDimensions(project, options.resolution);
  const exportProject: Project = { ...project, width, height };

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser doesn't support canvas rendering, so export can't run here.");

  const videoStream = canvas.captureStream(options.fps);
  const audioDestination = audioEngine.createRecordingDestination();
  const audioMedia = project.media.filter((m) => m.type === "video" || m.type === "audio");
  audioMedia.forEach((m) => audioEngine.tapForRecording(m.id, audioDestination));

  const combined = new MediaStream([...videoStream.getVideoTracks(), ...audioDestination.stream.getAudioTracks()]);

  const mimeCandidates = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "video/webm";
  const bitrate = options.quality === "custom" ? (options.customBitrateKbps ?? 6000) * 1000 : QUALITY_BITRATE[options.quality] ?? QUALITY_BITRATE.medium;

  const recorder = new MediaRecorder(combined, { mimeType, videoBitsPerSecond: bitrate });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const recordingDone = new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
  });

  onProgress({ phase: "rendering", progress: 0, message: "Rendering frames…" });
  recorder.start(250);

  const duration = Math.max(0.1, project.duration);
  const startedAt = performance.now();

  await new Promise<void>((resolve) => {
    function step() {
      const elapsed = (performance.now() - startedAt) / 1000;
      const time = Math.min(duration, elapsed);

      const active = getActiveClips(project, time);
      for (const asset of audioMedia) {
        if (asset.type === "image" || asset.type === "gif") continue;
        const el = mediaPool.get(asset.id) as HTMLMediaElement | undefined;
        if (!el) continue;
        const entry = active.find((a) => a.clip.mediaId === asset.id);
        if (!entry) {
          if (!el.paused) el.pause();
          continue;
        }
        const target = entry.clip.sourceStart + entry.localTime * entry.clip.speed;
        if (Math.abs(el.currentTime - target) > 0.2) {
          try {
            el.currentTime = target;
          } catch {
            /* ignore */
          }
        }
        el.playbackRate = entry.clip.speed;
        audioEngine.setGain(asset.id, clipVolumeAt(entry.clip, entry.localTime));
        if (el.paused) void el.play().catch(() => undefined);
      }

      renderFrame(ctx!, exportProject, time);
      onProgress({
        phase: "rendering",
        progress: Math.min(0.85, (time / duration) * 0.85),
        message: `Rendering… ${time.toFixed(1)}s / ${duration.toFixed(1)}s`,
      });

      if (time >= duration) {
        resolve();
        return;
      }
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  });

  recorder.stop();
  for (const asset of audioMedia) {
    const el = mediaPool.get(asset.id) as HTMLMediaElement | undefined;
    el?.pause();
    audioEngine.untapFromRecording(asset.id, audioDestination);
  }

  const webmBlob = await recordingDone;

  if (options.format === "webm") {
    onProgress({ phase: "done", progress: 1, message: "Export complete" });
    return webmBlob;
  }

  onProgress({ phase: "encoding", progress: 0.86, message: "Converting to MP4…" });
  try {
    const mp4 = await transcodeToMp4(webmBlob, (ratio) => {
      onProgress({ phase: "encoding", progress: 0.86 + ratio * 0.14, message: "Converting to MP4…" });
    });
    onProgress({ phase: "done", progress: 1, message: "Export complete" });
    return mp4;
  } catch (err) {
    onProgress({
      phase: "done",
      progress: 1,
      message: "MP4 conversion wasn't available in this browser, so here's a WebM file instead.",
    });
    return webmBlob;
  }
}

export function assetsNeedingAudio(media: MediaAsset[]): MediaAsset[] {
  return media.filter((m) => m.type === "video" || m.type === "audio");
}
