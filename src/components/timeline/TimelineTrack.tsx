import { useRef, useState } from "react";
import { Lock, Unlock, Eye, EyeOff, Volume2, VolumeX, GripVertical, X } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import type { Track } from "../../types";
import TimelineClip from "./TimelineClip";

export default function TimelineTrack({ track, zoom, contentWidth }: { track: Track; zoom: number; contentWidth: number }) {
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const setSelection = useEditorStore((s) => s.setSelection);
  const toggleTrackProp = useEditorStore((s) => s.toggleTrackProp);
  const removeTrack = useEditorStore((s) => s.removeTrack);
  const renameTrack = useEditorStore((s) => s.renameTrack);
  const addMediaClipToTrack = useEditorStore((s) => s.addMediaClipToTrack);
  const project = useEditorStore((s) => s.project);
  const pushError = useEditorStore((s) => s.pushError);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(track.name);
  const inputRef = useRef<HTMLInputElement>(null);
  const accent: Record<Track["type"], string> = {
    video: "bg-slate-300",
    audio: "bg-emerald-400",
    text: "bg-amber-400",
    caption: "bg-sky-400",
    effect: "bg-violet-400",
    overlay: "bg-rose-400",
  };

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (track.locked) return;
    const mediaId = e.dataTransfer.getData("application/x-framewright-media");
    if (!mediaId || !project) return;
    const asset = project.media.find((m) => m.id === mediaId);
    if (!asset) return;
    const compatible =
      (track.type === "video" && (asset.type === "video" || asset.type === "image" || asset.type === "gif")) ||
      (track.type === "audio" && asset.type === "audio") ||
      track.type === "overlay";
    if (!compatible) {
      pushError(`"${asset.name}" can't be dropped on a ${track.type} track.`);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const time = Math.max(0, (e.clientX - rect.left) / zoom);
    addMediaClipToTrack(asset.id, track.id, time);
  }

  return (
    <div className="flex" style={{ height: track.height }}>
      <div className="sticky left-0 z-10 bg-panel/95 backdrop-blur-sm border-r border-b border-line flex items-center gap-1.5 px-2 shrink-0" style={{ width: 152 }}>
        <GripVertical size={12} className="text-text-dim shrink-0" />
        <span className={`w-1.5 h-1.5 rounded-full ${accent[track.type]} shrink-0`} />
        {renaming ? (
          <input
            ref={inputRef}
            autoFocus
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={() => {
              renameTrack(track.id, draftName.trim());
              setRenaming(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") {
                setDraftName(track.name);
                setRenaming(false);
              }
            }}
            className="flex-1 min-w-0 bg-canvas border border-line rounded px-1 text-[11px] outline-none focus:border-accent"
          />
        ) : (
          <span
            onDoubleClick={() => {
              setDraftName(track.name);
              setRenaming(true);
            }}
            className="text-[11px] text-text-dim truncate flex-1"
            title="Double-click to rename"
          >
            {track.name}
          </span>
        )}
        <button onClick={() => toggleTrackProp(track.id, "muted")} className="text-text-dim hover:text-text shrink-0" title="Mute">
          {track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
        </button>
        <button onClick={() => toggleTrackProp(track.id, "locked")} className="text-text-dim hover:text-text shrink-0" title="Lock">
          {track.locked ? <Lock size={12} /> : <Unlock size={12} />}
        </button>
        <button onClick={() => toggleTrackProp(track.id, "hidden")} className="text-text-dim hover:text-text shrink-0" title="Hide">
          {track.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
        </button>
        <button onClick={() => removeTrack(track.id)} className="text-text-dim hover:text-red-400 shrink-0" title="Remove track">
          <X size={12} />
        </button>
      </div>
      <div
        data-framewright-track-id={track.id}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        onClick={(e) => {
          // Only deselect when clicking the empty track background itself — not
          // when this click is bubbling up after selecting a clip inside it.
          if (e.target === e.currentTarget) setSelection([]);
        }}
        className={`relative border-b border-line ${track.locked ? "opacity-60" : ""}`}
        style={{ width: contentWidth }}
      >
        {track.clips.map((clip) => (
          <TimelineClip key={clip.id} clip={clip} track={track} zoom={zoom} selected={selectedClipIds.includes(clip.id)} />
        ))}
      </div>
    </div>
  );
}
