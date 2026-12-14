import { ZoomIn, ZoomOut, Scissors, Trash2, Copy, Plus, Maximize } from "lucide-react";
import { useRef } from "react";
import { useEditorStore } from "../../store/projectStore";
import TimelineRuler from "./TimelineRuler";
import TimelineTrack from "./TimelineTrack";

const LABEL_WIDTH = 152;

export default function Timeline() {
  const project = useEditorStore((s) => s.project);
  const zoom = useEditorStore((s) => s.zoom);
  const setZoom = useEditorStore((s) => s.setZoom);
  const playhead = useEditorStore((s) => s.playhead);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const splitClipAt = useEditorStore((s) => s.splitClipAt);
  const deleteClip = useEditorStore((s) => s.deleteClip);
  const duplicateClip = useEditorStore((s) => s.duplicateClip);
  const addTrack = useEditorStore((s) => s.addTrack);
  const scrollRef = useRef<HTMLDivElement>(null);

  if (!project) return null;

  const contentWidth = Math.max(1200, (project.duration + 30) * zoom);
  const selectedId = selectedClipIds[0];
  const selectedClip = project.tracks.flatMap((track) => track.clips).find((clip) => clip.id === selectedId);

  function handleWheel(e: React.WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoom(zoom - e.deltaY * 0.4);
  }

  function fitToWindow() {
    const container = scrollRef.current;
    if (!container || !project) return;
    const available = container.clientWidth - LABEL_WIDTH - 40;
    const target = Math.max(0.1, project.duration);
    setZoom(Math.max(10, Math.min(400, available / target)));
  }

  return (
    <div className="flex flex-col h-full bg-panel">
      <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-line bg-panel/95 backdrop-blur-sm shrink-0">
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-text-dim mr-1">Timeline</span>
        <div className="w-px h-4 bg-line mr-1" />
        <button
          disabled={!selectedId}
          onClick={() => selectedId && splitClipAt(selectedId, playhead)}
          className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md hover:bg-panel-raised text-text-dim hover:text-text disabled:opacity-30 transition-colors"
          title="Split at playhead (S)"
        >
          <Scissors size={12} /> Split
        </button>
        <button
          disabled={!selectedId}
          onClick={() => selectedId && duplicateClip(selectedId)}
          className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md hover:bg-panel-raised text-text-dim hover:text-text disabled:opacity-30 transition-colors"
          title="Duplicate (Ctrl+D)"
        >
          <Copy size={12} /> Duplicate
        </button>
        <button
          disabled={!selectedId}
          onClick={() => selectedId && deleteClip(selectedId)}
          className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md hover:bg-panel-raised text-text-dim hover:text-red-400 disabled:opacity-30 transition-colors"
          title="Delete (Del)"
        >
          <Trash2 size={12} /> Delete
        </button>
        <div className="w-px h-4 bg-line mx-1" />
        <button
          onClick={() => addTrack("video")}
          className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md hover:bg-panel-raised text-text-dim hover:text-text transition-colors"
        >
          <Plus size={12} /> Video track
        </button>
        <button
          onClick={() => addTrack("audio")}
          className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md hover:bg-panel-raised text-text-dim hover:text-text transition-colors"
        >
          <Plus size={12} /> Audio track
        </button>
        <button
          onClick={() => addTrack("text")}
          className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md hover:bg-panel-raised text-text-dim hover:text-text transition-colors"
        >
          <Plus size={12} /> Text track
        </button>
        <button
          onClick={() => addTrack("overlay")}
          className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md hover:bg-panel-raised text-text-dim hover:text-text transition-colors"
        >
          <Plus size={12} /> Overlay track
        </button>

        {selectedClip && <span className="ml-auto max-w-36 truncate rounded-md bg-accent/10 px-2 py-1 text-[10px] text-accent">Editing {selectedClip.label ?? selectedClip.text?.content ?? "artifact"}</span>}
        <div className={`${selectedClip ? "ml-1" : "ml-auto"} flex items-center gap-1.5 rounded-md border border-line/80 bg-canvas/30 px-1.5 py-0.5`}>
          <button onClick={fitToWindow} className="p-1 rounded hover:bg-panel-raised text-text-dim hover:text-text" title="Fit timeline to window">
            <Maximize size={13} />
          </button>
          <div className="w-px h-4 bg-line mx-0.5" />
          <button onClick={() => setZoom(zoom - 20)} className="p-1 rounded hover:bg-panel-raised text-text-dim hover:text-text" title="Zoom out">
            <ZoomOut size={13} />
          </button>
          <input type="range" min={10} max={400} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-24" />
          <button onClick={() => setZoom(zoom + 20)} className="p-1 rounded hover:bg-panel-raised text-text-dim hover:text-text" title="Zoom in">
            <ZoomIn size={13} />
          </button>
          <span className="w-10 text-right text-[10px] tabular-nums text-text-dim">{Math.round(zoom)}%</span>
        </div>
      </div>

      <div ref={scrollRef} onWheel={handleWheel} className="flex-1 overflow-auto relative">
        <div style={{ width: LABEL_WIDTH + contentWidth, position: "relative" }}>
          <div className="flex sticky top-0 z-20 bg-panel">
            <div className="sticky left-0 z-30 bg-panel border-r border-b border-line shrink-0" style={{ width: LABEL_WIDTH, height: 24 }} />
            <TimelineRuler zoom={zoom} width={contentWidth} />
          </div>

          {project.tracks.map((track) => (
            <TimelineTrack key={track.id} track={track} zoom={zoom} contentWidth={contentWidth} />
          ))}

          <div
            className="absolute top-0 bottom-0 w-px bg-signal pointer-events-none z-10"
            style={{ left: LABEL_WIDTH + playhead * zoom, height: 24 + project.tracks.reduce((a, t) => a + t.height + 1, 0) }}
          >
            <div className="w-2.5 h-2.5 bg-signal rotate-45 -ml-[5px] -mt-1" />
          </div>
        </div>
      </div>
    </div>
  );
}
