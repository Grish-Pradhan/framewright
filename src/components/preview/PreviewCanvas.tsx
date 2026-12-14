import { useRef, useState } from "react";
import { useEditorStore } from "../../store/projectStore";
import { getActiveClips } from "../../lib/renderFrame";
import { usePlaybackEngine } from "../../hooks/usePlaybackEngine";
import { pauseHistory, resumeHistory } from "../../lib/historyControl";
import { rafThrottle } from "../../lib/rafThrottle";

interface Props {
  fitScale: number;
}

interface DragState {
  clipId: string;
  pointerId: number;
  lastPoint: { x: number; y: number };
  grabOffset: { x: number; y: number };
}

interface CropDragState {
  clipId: string;
  pointerId: number;
  mode: "move" | "resize";
  corner?: "nw" | "ne" | "sw" | "se";
  startPoint: { x: number; y: number };
  startCrop: { x: number; y: number; width: number; height: number };
}

interface MaskDragState {
  clipId: string;
  mode: "move" | "resize";
  corner?: "nw" | "ne" | "sw" | "se";
  startPoint: { x: number; y: number };
  startMask: { x: number; y: number; width: number; height: number };
}

export default function PreviewCanvas({ fitScale }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  usePlaybackEngine(canvasRef);

  const project = useEditorStore((s) => s.project);
  const playhead = useEditorStore((s) => s.playhead);
  const setSelection = useEditorStore((s) => s.setSelection);
  const updateClip = useEditorStore((s) => s.updateClip);
  const selectedClipId = useEditorStore((s) => s.selectedClipIds[0]);
  const [dragging, setDragging] = useState(false);
  const [cropDragging, setCropDragging] = useState(false);
  const [maskDragging, setMaskDragging] = useState(false);

  const dragRef = useRef<DragState | null>(null);
  const cropDragRef = useRef<CropDragState | null>(null);
  const maskDragRef = useRef<MaskDragState | null>(null);
  const throttledCommit = useRef(
    rafThrottle(() => {
      const drag = dragRef.current;
      const proj = useEditorStore.getState().project;
      if (!drag || !proj) return;
      const clip = proj.tracks.flatMap((t) => t.clips).find((c) => c.id === drag.clipId);
      if (!clip) return;
      updateClip(drag.clipId, {
        transform: {
          ...clip.transform,
          x: Math.min(1, Math.max(0, (drag.lastPoint.x - drag.grabOffset.x) / proj.width)),
          y: Math.min(1, Math.max(0, (drag.lastPoint.y - drag.grabOffset.y) / proj.height)),
        },
      });
    })
  );

  if (!project) return null;

  function toCanvasPoint(e: React.PointerEvent<HTMLElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * project!.width;
    const y = ((e.clientY - rect.top) / rect.height) * project!.height;
    return { x, y };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLElement>) {
    const point = toCanvasPoint(e);
    const active = getActiveClips(project!, playhead).filter(
      (a) => !a.track.locked && a.track.type !== "audio" && (a.clip.mediaId || a.clip.text || a.clip.sticker)
    );
    function containsPoint(entry: (typeof active)[number]): boolean {
      const { clip } = entry;
      const centerX = clip.transform.x * project!.width;
      const centerY = clip.transform.y * project!.height;
      const deltaX = Math.abs(point.x - centerX);
      const deltaY = Math.abs(point.y - centerY);
      if (clip.sticker) {
        const stickerSize = 128 * clip.transform.scale;
        return deltaX <= stickerSize / 2 && deltaY <= stickerSize / 2;
      }
      if (clip.text) return Math.hypot(point.x - centerX, point.y - centerY) < 180 * clip.transform.scale;
      const asset = project!.media.find((item) => item.id === clip.mediaId);
      if (!asset?.width || !asset.height) return Math.hypot(point.x - centerX, point.y - centerY) < 160 * clip.transform.scale;
      const crop = clip.crop;
      const sourceRatio = crop.enabled && crop.height > 0 ? (crop.width * asset.width) / (crop.height * asset.height) : asset.width / asset.height;
      const canvasRatio = project!.width / project!.height;
      const baseWidth = sourceRatio > canvasRatio ? project!.width : project!.height * sourceRatio;
      const baseHeight = sourceRatio > canvasRatio ? project!.width / sourceRatio : project!.height;
      return deltaX <= (baseWidth * clip.transform.scale) / 2 && deltaY <= (baseHeight * clip.transform.scale) / 2;
    }
    // Prefer visible overlay content over a full-frame background video.
    const hit = [...active]
      .reverse()
      .sort((a, b) => {
        const aPriority = a.clip.sticker || a.clip.text || a.track.type === "overlay" ? 1 : 0;
        const bPriority = b.clip.sticker || b.clip.text || b.track.type === "overlay" ? 1 : 0;
        return bPriority - aPriority;
      })
      .find(containsPoint);
    if (hit) {
      setSelection([hit.clip.id]);
      dragRef.current = {
        clipId: hit.clip.id,
        pointerId: e.pointerId,
        lastPoint: point,
        grabOffset: {
          x: point.x - hit.clip.transform.x * project!.width,
          y: point.y - hit.clip.transform.y * project!.height,
        },
      };
      setDragging(true);
      pauseHistory();
      e.currentTarget.setPointerCapture(e.pointerId);
    } else {
      setSelection([]);
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    drag.lastPoint = toCanvasPoint(e);
    throttledCommit.current();
  }

  function handlePointerUp() {
    const wasDragging = !!dragRef.current;
    throttledCommit.current.cancel();
    if (dragRef.current) {
      // Commit the final position once more so the whole drag is a single undo step.
      const drag = dragRef.current;
      const proj = useEditorStore.getState().project;
      const clip = proj?.tracks.flatMap((t) => t.clips).find((c) => c.id === drag.clipId);
      dragRef.current = null;
      resumeHistory();
      if (clip && proj) {
        updateClip(drag.clipId, {
          transform: {
            ...clip.transform,
            x: Math.min(1, Math.max(0, (drag.lastPoint.x - drag.grabOffset.x) / proj.width)),
            y: Math.min(1, Math.max(0, (drag.lastPoint.y - drag.grabOffset.y) / proj.height)),
          },
        });
      }
    }
    if (wasDragging) setDragging(false);
  }

  function handleCropPointerDown(e: React.PointerEvent<HTMLDivElement>, mode: CropDragState["mode"], corner?: CropDragState["corner"]) {
    const currentProject = useEditorStore.getState().project;
    const clip = currentProject?.tracks.flatMap((t) => t.clips).find((c) => c.id === selectedClipId);
    if (!clip?.crop.enabled || !currentProject) return;
    const point = toCanvasPoint(e as unknown as React.PointerEvent<HTMLCanvasElement>);
    cropDragRef.current = {
      clipId: clip.id,
      pointerId: e.pointerId,
      mode,
      corner,
      startPoint: point,
      startCrop: { x: clip.crop.x, y: clip.crop.y, width: clip.crop.width, height: clip.crop.height },
    };
    setCropDragging(true);
    pauseHistory();
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleCropPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = cropDragRef.current;
    const currentProject = useEditorStore.getState().project;
    if (!drag || !currentProject) return;
    const clip = currentProject.tracks.flatMap((t) => t.clips).find((c) => c.id === drag.clipId);
    if (!clip) return;

    const point = toCanvasPoint(e as unknown as React.PointerEvent<HTMLCanvasElement>);
    const dx = (point.x - drag.startPoint.x) / currentProject.width;
    const dy = (point.y - drag.startPoint.y) / currentProject.height;
    const start = drag.startCrop;
    let x = start.x;
    let y = start.y;
    let width = start.width;
    let height = start.height;

    if (drag.mode === "move") {
      x = Math.min(1 - width, Math.max(0, start.x + dx));
      y = Math.min(1 - height, Math.max(0, start.y + dy));
    } else {
      const corner = drag.corner!;
      const horizontal = corner.includes("e") ? dx : -dx;
      const vertical = corner.includes("s") ? dy : -dy;
      const sizeDelta = Math.abs(horizontal) > Math.abs(vertical) ? horizontal : vertical;
      const minSize = 0.08;
      const asset = currentProject.media.find((item) => item.id === clip.mediaId);
      const sourceRatio = asset?.width && asset.height ? asset.height / asset.width : start.height / start.width;
      width = Math.min(1, Math.max(minSize, start.width + sizeDelta));
      height = Math.min(1, Math.max(minSize * sourceRatio, width * sourceRatio));
      if (height > 1) {
        height = 1;
        width = Math.max(minSize, height / sourceRatio);
      }
      if (corner.includes("w")) x = start.x + start.width - width;
      if (corner.includes("n")) y = start.y + start.height - height;
      x = Math.min(1 - width, Math.max(0, x));
      y = Math.min(1 - height, Math.max(0, y));
    }

    updateClip(drag.clipId, { crop: { ...clip.crop, x, y, width, height } });
  }

  function handleCropPointerUp() {
    if (!cropDragRef.current) return;
    cropDragRef.current = null;
    setCropDragging(false);
    resumeHistory();
  }

  function handleMaskPointerDown(e: React.PointerEvent<HTMLDivElement>, mode: MaskDragState["mode"], corner?: MaskDragState["corner"]) {
    const currentProject = useEditorStore.getState().project;
    const clip = currentProject?.tracks.flatMap((t) => t.clips).find((c) => c.id === selectedClipId);
    if (!clip?.mask?.enabled || !currentProject) return;
    maskDragRef.current = {
      clipId: clip.id,
      mode,
      corner,
      startPoint: toCanvasPoint(e as unknown as React.PointerEvent<HTMLCanvasElement>),
      startMask: { x: clip.mask.x, y: clip.mask.y, width: clip.mask.width, height: clip.mask.height },
    };
    setMaskDragging(true);
    pauseHistory();
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleMaskPointerMove(e: React.PointerEvent<HTMLDivElement>, mediaWidth: number, mediaHeight: number) {
    const drag = maskDragRef.current;
    const currentProject = useEditorStore.getState().project;
    if (!drag || !currentProject) return;
    const clip = currentProject.tracks.flatMap((t) => t.clips).find((c) => c.id === drag.clipId);
    if (!clip?.mask) return;

    const point = toCanvasPoint(e as unknown as React.PointerEvent<HTMLCanvasElement>);
    const dx = (point.x - drag.startPoint.x) / (mediaWidth / fitScale);
    const dy = (point.y - drag.startPoint.y) / (mediaHeight / fitScale);
    const start = drag.startMask;
    let x = start.x;
    let y = start.y;
    let width = start.width;
    let height = start.height;

    if (drag.mode === "move") {
      x = Math.min(1 - width, Math.max(0, start.x + dx));
      y = Math.min(1 - height, Math.max(0, start.y + dy));
    } else {
      const corner = drag.corner!;
      width = Math.min(1, Math.max(0.05, start.width + (corner.includes("e") ? dx : -dx)));
      height = Math.min(1, Math.max(0.05, start.height + (corner.includes("s") ? dy : -dy)));
      if (corner.includes("w")) x = start.x + start.width - width;
      if (corner.includes("n")) y = start.y + start.height - height;
      x = Math.min(1 - width, Math.max(0, x));
      y = Math.min(1 - height, Math.max(0, y));
    }

    updateClip(drag.clipId, { mask: { ...clip.mask, x, y, width, height } });
  }

  function handleMaskPointerUp() {
    if (!maskDragRef.current) return;
    maskDragRef.current = null;
    setMaskDragging(false);
    resumeHistory();
  }

  return (
    <div className="relative shrink-0" style={{ width: project.width * fitScale, height: project.height * fitScale }}>
      <canvas
        ref={canvasRef}
        width={project.width}
        height={project.height}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        style={{
          width: project.width * fitScale,
          height: project.height * fitScale,
          cursor: dragging ? "grabbing" : "default",
        }}
        className="rounded-lg shadow-2xl shadow-black/60 bg-black touch-none"
      />
      {(() => {
        const selectedClip = project.tracks.flatMap((t) => t.clips).find((c) => c.id === selectedClipId);
        const crop = selectedClip?.crop;
        const active = selectedClip && getActiveClips(project, playhead).some((a) => a.clip.id === selectedClip.id);
        const asset = selectedClip?.mediaId ? project.media.find((item) => item.id === selectedClip.mediaId) : undefined;
        const mask = selectedClip?.mask;
        const selectedMedia = !!selectedClip?.mediaId && !!active && !!asset?.width && !!asset.height;
        const sourceRatio = selectedMedia && asset?.width && asset.height
          ? crop?.enabled && crop.height > 0 ? (crop.width * asset.width) / (crop.height * asset.height) : asset.width / asset.height
          : 1;
        const canvasRatio = project.width / project.height;
        const scale = selectedClip?.transform.scale ?? 1;
        const mediaWidth = (sourceRatio > canvasRatio ? project.width * fitScale : project.height * fitScale * sourceRatio) * scale;
        const mediaHeight = (sourceRatio > canvasRatio ? project.width * fitScale / sourceRatio : project.height * fitScale) * scale;
        const mediaLeft = selectedClip ? selectedClip.transform.x * project.width * fitScale - mediaWidth / 2 : 0;
        const mediaTop = selectedClip ? selectedClip.transform.y * project.height * fitScale - mediaHeight / 2 : 0;
        const handleClass = "absolute w-3 h-3 bg-white border-2 border-accent rounded-sm shadow-md";
        const cropOverlay = selectedMedia && crop?.enabled ? { left: mediaLeft, top: mediaTop, width: mediaWidth, height: mediaHeight } : null;
        const maskOverlay = selectedMedia && mask?.enabled
          ? {
              left: mediaLeft + mask.x * mediaWidth,
              top: mediaTop + mask.y * mediaHeight,
              width: mask.width * mediaWidth,
              height: mask.height * mediaHeight,
            }
          : null;
        const activeArtifactOverlays = getActiveClips(project, playhead)
          .filter((entry) => !entry.track.locked && (entry.clip.mediaId || entry.clip.text || entry.clip.sticker))
          .sort((a, b) => {
            const aPriority = a.clip.sticker || a.clip.text || a.track.type === "overlay" ? 1 : 0;
            const bPriority = b.clip.sticker || b.clip.text || b.track.type === "overlay" ? 1 : 0;
            return aPriority - bPriority;
          })
          .map((entry) => {
            const entryAsset = entry.clip.mediaId ? project.media.find((item) => item.id === entry.clip.mediaId) : undefined;
            const entryRatio = entryAsset?.width && entryAsset.height
              ? entry.clip.crop.enabled && entry.clip.crop.height > 0
                ? (entry.clip.crop.width * entryAsset.width) / (entry.clip.crop.height * entryAsset.height)
                : entryAsset.width / entryAsset.height
              : 1;
            const entryWidth = entry.clip.sticker
              ? 128 * entry.clip.transform.scale * fitScale
              : entry.clip.text
                ? 220 * entry.clip.transform.scale * fitScale
                : (entryRatio > canvasRatio ? project.width * fitScale : project.height * fitScale * entryRatio) * entry.clip.transform.scale;
            const entryHeight = entry.clip.sticker
              ? 128 * entry.clip.transform.scale * fitScale
              : entry.clip.text
                ? 120 * entry.clip.transform.scale * fitScale
                : (entryRatio > canvasRatio ? project.width * fitScale / entryRatio : project.height * fitScale) * entry.clip.transform.scale;
            return {
              clip: entry.clip,
              style: {
                left: entry.clip.transform.x * project.width * fitScale - entryWidth / 2,
                top: entry.clip.transform.y * project.height * fitScale - entryHeight / 2,
                width: entryWidth,
                height: entryHeight,
              },
            };
          });
        return (
          <>
            {activeArtifactOverlays.map(({ clip, style }) => (
              <div
                key={clip.id}
                className={`absolute z-20 rounded-sm cursor-move touch-none ${clip.id === selectedClipId ? "border border-accent/80" : "border border-transparent hover:border-accent/60"}`}
                style={style}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  handlePointerDown(e);
                }}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
              />
            ))}
            {cropOverlay && (
              <div
                className="absolute border-2 border-accent/90 bg-accent/10 touch-none"
                style={{ ...cropOverlay, cursor: cropDragging ? "grabbing" : "move" }}
                onPointerDown={(e) => handleCropPointerDown(e, "move")}
                onPointerMove={handleCropPointerMove}
                onPointerUp={handleCropPointerUp}
              >
                {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                  <div
                    key={corner}
                    className={`${handleClass} ${corner === "nw" ? "-left-1.5 -top-1.5 cursor-nwse-resize" : ""} ${corner === "ne" ? "-right-1.5 -top-1.5 cursor-nesw-resize" : ""} ${corner === "sw" ? "-left-1.5 -bottom-1.5 cursor-nesw-resize" : ""} ${corner === "se" ? "-right-1.5 -bottom-1.5 cursor-nwse-resize" : ""}`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      handleCropPointerDown(e, "resize", corner);
                    }}
                    onPointerMove={handleCropPointerMove}
                    onPointerUp={handleCropPointerUp}
                  />
                ))}
              </div>
            )}
            {maskOverlay && (
              <div
                className={`absolute border-2 border-signal bg-signal/15 touch-none ${mask?.shape === "circle" ? "rounded-full" : ""}`}
                style={{ ...maskOverlay, cursor: maskDragging ? "grabbing" : "move" }}
                onPointerDown={(e) => handleMaskPointerDown(e, "move")}
                onPointerMove={(e) => handleMaskPointerMove(e, mediaWidth, mediaHeight)}
                onPointerUp={handleMaskPointerUp}
              >
                  {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                    <div
                      key={corner}
                      className={`${handleClass} ${corner === "nw" ? "-left-1.5 -top-1.5 cursor-nwse-resize" : ""} ${corner === "ne" ? "-right-1.5 -top-1.5 cursor-nesw-resize" : ""} ${corner === "sw" ? "-left-1.5 -bottom-1.5 cursor-nesw-resize" : ""} ${corner === "se" ? "-right-1.5 -bottom-1.5 cursor-nwse-resize" : ""}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        handleMaskPointerDown(e, "resize", corner);
                      }}
                      onPointerMove={(e) => handleMaskPointerMove(e, mediaWidth, mediaHeight)}
                      onPointerUp={handleMaskPointerUp}
                    />
                  ))}
              </div>
            )}
          </>
        );
      })()}
    </div>
  );
}
