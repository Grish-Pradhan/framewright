import { useRef, useState } from "react";
import { Type, Music2, Captions, Film, Image as ImageIcon, Smile, Scissors, Copy, Trash2, Wand2 } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import { pauseHistory, resumeHistory } from "../../lib/historyControl";
import { rafThrottle } from "../../lib/rafThrottle";
import { EFFECT_LABELS } from "../../lib/effects";
import type { Clip, Track } from "../../types";

interface Props {
  clip: Clip;
  track: Track;
  zoom: number;
  selected: boolean;
}

type DragMode = "move" | "trim-start" | "trim-end";

function ClipIcon({ clip, track }: { clip: Clip; track: Track }) {
  const size = 11;
  if (track.type === "text") return <Type size={size} />;
  if (track.type === "caption") return <Captions size={size} />;
  if (track.type === "audio") return <Music2 size={size} />;
  if (clip.sticker) return <Smile size={size} />;
  if (clip.mediaId) return track.type === "video" ? <Film size={size} /> : <ImageIcon size={size} />;
  return null;
}

function Waveform({ peaks }: { peaks: number[] }) {
  // Downsample to a manageable number of bars regardless of source resolution.
  const bars = 60;
  const step = Math.max(1, Math.floor(peaks.length / bars));
  const sampled: number[] = [];
  for (let i = 0; i < peaks.length; i += step) sampled.push(peaks[i]);

  return (
    <div className="absolute inset-x-1 bottom-1 top-4 flex items-end gap-px pointer-events-none opacity-70">
      {sampled.map((p, i) => (
        <div key={i} className="flex-1 bg-white/70 rounded-sm" style={{ height: `${Math.max(6, p * 100)}%` }} />
      ))}
    </div>
  );
}

export default function TimelineClip({ clip, track, zoom, selected }: Props) {
  const setSelection = useEditorStore((s) => s.setSelection);
  const moveClip = useEditorStore((s) => s.moveClip);
  const trimClipStart = useEditorStore((s) => s.trimClipStart);
  const trimClipEnd = useEditorStore((s) => s.trimClipEnd);
  const splitClipAt = useEditorStore((s) => s.splitClipAt);
  const duplicateClip = useEditorStore((s) => s.duplicateClip);
  const deleteClip = useEditorStore((s) => s.deleteClip);
  const playhead = useEditorStore((s) => s.playhead);
  const project = useEditorStore((s) => s.project);

  const dragRef = useRef<{ mode: DragMode; startX: number; origStart: number; origDuration: number; lastClientX: number; lastClientY: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const asset = clip.mediaId ? project?.media.find((m) => m.id === clip.mediaId) : undefined;

  function snapTime(target: number): number {
    const store = useEditorStore.getState();
    const threshold = 10 / zoom; // ~10px snap radius
    const candidates: number[] = [store.playhead];
    for (const t of store.project?.tracks ?? []) {
      for (const c of t.clips) {
        if (c.id === clip.id) continue;
        candidates.push(c.start, c.start + c.duration);
      }
    }
    let best = target;
    let bestDist = threshold;
    for (const c of candidates) {
      const dist = Math.abs(target - c);
      if (dist < bestDist) {
        best = c;
        bestDist = dist;
      }
    }
    return best;
  }

  function applyDrag(mode: DragMode, deltaSec: number, origStart: number, origDuration: number) {
    if (mode === "move") {
      const rawStart = Math.max(0, origStart + deltaSec);
      const snappedStart = snapTime(rawStart);
      const snappedEnd = snapTime(rawStart + origDuration) - origDuration;
      const finalStart = Math.abs(snappedStart - rawStart) <= Math.abs(snappedEnd - rawStart) ? snappedStart : snappedEnd;
      const drag = dragRef.current;
      const target = drag ? document.elementFromPoint(drag.lastClientX, drag.lastClientY)?.closest<HTMLElement>("[data-framewright-track-id]") : null;
      const targetTrackId = target?.dataset.framewrightTrackId ?? clip.trackId;
      const targetTrack = project?.tracks.find((item) => item.id === targetTrackId);
      const canMoveToTrack = targetTrack && targetTrack.type === track.type && !targetTrack.locked;
      moveClip(clip.id, canMoveToTrack ? targetTrack.id : clip.trackId, Math.max(0, finalStart));
    } else if (mode === "trim-start") {
      trimClipStart(clip.id, Math.max(0, origStart + deltaSec));
    } else {
      trimClipEnd(clip.id, Math.max(origStart + 0.1, origStart + origDuration + deltaSec));
    }
  }

  function onPointerDown(e: React.PointerEvent, mode: DragMode) {
    if (track.locked) return;
    e.stopPropagation();
    setMenu(null);
    setSelection([clip.id]);
    dragRef.current = { mode, startX: e.clientX, origStart: clip.start, origDuration: clip.duration, lastClientX: e.clientX, lastClientY: e.clientY };
    // Pause undo-history tracking for the duration of the drag: without this, every
    // pixel of mouse movement pushes a full snapshot onto the history stack and can
    // freeze the tab within a second or two.
    pauseHistory();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    drag.lastClientX = e.clientX;
    drag.lastClientY = e.clientY;
    throttledMove.current();
  }

  const throttledMove = useRef(
    rafThrottle(() => {
      const drag = dragRef.current;
      if (!drag) return;
      const deltaSec = (drag.lastClientX - drag.startX) / zoom;
      applyDrag(drag.mode, deltaSec, drag.origStart, drag.origDuration);
    })
  );

  function onPointerUp(e: React.PointerEvent) {
    const drag = dragRef.current;
    dragRef.current = null;
    throttledMove.current.cancel();
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    resumeHistory();
    if (drag) {
      // Re-apply the final position once more now that tracking has resumed, so the
      // whole drag collapses into exactly one undo step.
      const deltaSec = (drag.lastClientX - drag.startX) / zoom;
      applyDrag(drag.mode, deltaSec, drag.origStart, drag.origDuration);
    }
  }

  function onDoubleClick() {
    if (playhead > clip.start && playhead < clip.start + clip.duration) {
      splitClipAt(clip.id, playhead);
    }
  }

  function onContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    setSelection([clip.id]);
    setMenu({ x: e.clientX, y: e.clientY });
  }

  const left = clip.start * zoom;
  const width = Math.max(6, clip.duration * zoom);

  const colors: Record<Track["type"], string> = {
    video: "from-slate-600/95 to-slate-700/90 border-slate-400/60",
    audio: "from-emerald-700/90 to-emerald-800/85 border-emerald-400/55",
    text: "from-amber-700/90 to-amber-800/85 border-amber-400/55",
    caption: "from-sky-700/90 to-sky-800/85 border-sky-400/55",
    effect: "from-violet-700/90 to-violet-800/85 border-violet-400/55",
    overlay: "from-rose-700/90 to-rose-800/85 border-rose-400/55",
  };

  return (
    <>
      <div
        onPointerDown={(e) => onPointerDown(e, "move")}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        style={{ left, width }}
        className={`group absolute top-1 bottom-1 rounded-md border bg-gradient-to-b ${colors[track.type]} cursor-grab active:cursor-grabbing overflow-hidden select-none shadow-sm transition-shadow ${
          selected ? "ring-2 ring-white shadow-lg z-10" : "hover:brightness-110"
        }`}
        title={`${clip.label ?? "Clip"} — drag to move, edges to trim, double-click to split, right-click for options`}
      >
        {asset?.thumbnail && track.type === "video" && (
          <div
            className="absolute inset-0 opacity-30 bg-cover bg-center"
            style={{ backgroundImage: `url(${asset.thumbnail})` }}
          />
        )}
        <div className="relative flex items-center gap-1 px-1.5 pt-0.5 text-white/90 text-[10px] whitespace-nowrap overflow-hidden">
          <ClipIcon clip={clip} track={track} />
          <span className="truncate">{clip.text?.content ?? clip.label ?? "Clip"}</span>
        </div>
        {asset?.waveform && (track.type === "audio" || track.type === "video") && <Waveform peaks={asset.waveform} />}
        {clip.effects.length > 0 && (
          <div
            className="absolute right-1 bottom-1 z-10 flex items-center gap-1 rounded bg-black/50 px-1 py-0.5 text-[9px] text-white/90"
            title={`Effects: ${clip.effects.map((effect) => EFFECT_LABELS[effect.kind]).join(", ")}`}
          >
            <Wand2 size={9} className="text-signal" />
            <span>{clip.effects.length}</span>
          </div>
        )}
        {clip.keyframes.length > 0 && (
          <div className="absolute bottom-1 left-0 right-0 h-1 px-1.5">
            {clip.keyframes.map((k) => (
              <div key={k.id} className="absolute w-1.5 h-1.5 rotate-45 bg-signal" style={{ left: (k.time / clip.duration) * 100 + "%" }} />
            ))}
          </div>
        )}
        <div
          onPointerDown={(e) => onPointerDown(e, "trim-start")}
          className="absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize hover:bg-white/30 flex items-center justify-center"
        >
          <div className="w-0.5 h-3 bg-white/0 group-hover:bg-white/60 rounded-full" />
        </div>
        <div
          onPointerDown={(e) => onPointerDown(e, "trim-end")}
          className="absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize hover:bg-white/30 flex items-center justify-center"
        >
          <div className="w-0.5 h-3 bg-white/0 group-hover:bg-white/60 rounded-full" />
        </div>
      </div>

      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} onContextMenu={(e) => e.preventDefault()} />
          <div
            className="fixed z-50 fw-panel bg-panel-raised rounded-md shadow-2xl py-1 w-40 fw-fade-in"
            style={{ left: menu.x, top: menu.y }}
          >
            <button
              onClick={() => {
                splitClipAt(clip.id, playhead);
                setMenu(null);
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-text hover:bg-line text-left"
            >
              <Scissors size={12} /> Split at playhead
            </button>
            <button
              onClick={() => {
                duplicateClip(clip.id);
                setMenu(null);
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-text hover:bg-line text-left"
            >
              <Copy size={12} /> Duplicate
            </button>
            <button
              onClick={() => {
                deleteClip(clip.id);
                setMenu(null);
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-red-400 hover:bg-line text-left"
            >
              <Trash2 size={12} /> Delete
            </button>
          </div>
        </>
      )}
    </>
  );
}
