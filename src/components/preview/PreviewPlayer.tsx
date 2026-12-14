import { useEffect, useRef, useState } from "react";
import { Play, Pause, SkipBack, SkipForward, Maximize2, Square, RectangleHorizontal, RectangleVertical } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import PreviewCanvas from "./PreviewCanvas";
import { audioEngine } from "../../lib/audioEngine";

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const f = Math.floor((sec % 1) * 30);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
}

const ASPECTS = [
  { id: "16:9", icon: RectangleHorizontal },
  { id: "9:16", icon: RectangleVertical },
  { id: "1:1", icon: Square },
  { id: "4:5", icon: RectangleVertical },
] as const;

export default function PreviewPlayer() {
  const project = useEditorStore((s) => s.project);
  const playhead = useEditorStore((s) => s.playhead);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const setPlaying = useEditorStore((s) => s.setPlaying);
  const setPlayhead = useEditorStore((s) => s.setPlayhead);
  const setAspectRatio = useEditorStore((s) => s.setAspectRatio);
  const selectedClipId = useEditorStore((s) => s.selectedClipIds[0]);
  const setSelection = useEditorStore((s) => s.setSelection);
  const containerRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(0.3);

  useEffect(() => {
    function recalc() {
      if (!containerRef.current || !project) return;
      const { clientWidth, clientHeight } = containerRef.current;
      const scale = Math.min((clientWidth - 32) / project.width, (clientHeight - 32) / project.height);
      setFitScale(Math.max(0.05, scale));
    }
    recalc();
    const ro = new ResizeObserver(recalc);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [project?.width, project?.height]);

  if (!project) return null;
  const selectedClip = project.tracks.flatMap((track) => track.clips).find((clip) => clip.id === selectedClipId);

  function frameStep(dir: 1 | -1) {
    setPlaying(false);
    setPlayhead(Math.max(0, playhead + dir / project!.fps));
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-canvas">
      <div className="relative flex items-center justify-center gap-1.5 py-2 border-b border-line shrink-0">
        {ASPECTS.map(({ id, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setAspectRatio(id)}
            className={`flex items-center gap-1 text-[11px] px-2 py-1 rounded-md ${
              project.settings.aspectRatio === id ? "bg-accent text-white" : "text-text-dim hover:bg-panel-raised hover:text-text"
            }`}
          >
            <Icon size={12} /> {id}
          </button>
        ))}
        {selectedClip && (
          <button
            onClick={() => setSelection([])}
            className="absolute right-3 max-w-[180px] truncate rounded-md border border-accent/40 bg-accent/10 px-2 py-1 text-[10px] text-accent hover:bg-accent/20 transition-colors"
            title="Clear selection"
          >
            Selected: {selectedClip.label ?? selectedClip.text?.content ?? "Artifact"}
          </button>
        )}
      </div>

      <div ref={containerRef} className="flex-1 flex items-center justify-center p-4 min-h-0 relative">
        <PreviewCanvas fitScale={fitScale} />
        {project.media.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none p-8">
            <div className="text-center max-w-xs">
              <p className="text-sm text-text-dim mb-1">Your canvas is empty</p>
              <p className="text-xs text-text-dim/70">Upload a video, image, or audio file from the Media tab on the left to get started.</p>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center gap-3 px-4 py-2.5 border-t border-line shrink-0">
        <span className="text-[11px] text-text-dim font-mono tabular-nums w-20">{formatTime(playhead)}</span>
        <div className="flex items-center gap-1 mx-auto">
          <button onClick={() => frameStep(-1)} className="p-1.5 rounded-md hover:bg-panel-raised text-text-dim hover:text-text" title="Previous frame">
            <SkipBack size={15} />
          </button>
          <button
            onClick={() => {
              audioEngine.getContext();
              setPlaying(!isPlaying);
            }}
            className="p-2 rounded-full bg-accent hover:bg-accent/90 text-white mx-1"
            title="Play/Pause (Space)"
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} className="ml-0.5" />}
          </button>
          <button onClick={() => frameStep(1)} className="p-1.5 rounded-md hover:bg-panel-raised text-text-dim hover:text-text" title="Next frame">
            <SkipForward size={15} />
          </button>
        </div>
        <span className="text-[11px] text-text-dim font-mono tabular-nums w-20 text-right">{formatTime(project.duration)}</span>
        <button
          onClick={() => {
            const canvas = containerRef.current?.querySelector("canvas");
            canvas?.requestFullscreen?.();
          }}
          className="p-1.5 rounded-md hover:bg-panel-raised text-text-dim hover:text-text"
          title="Fullscreen"
        >
          <Maximize2 size={14} />
        </button>
      </div>
    </div>
  );
}
