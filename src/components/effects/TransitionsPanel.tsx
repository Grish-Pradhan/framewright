import { useEditorStore } from "../../store/projectStore";
import { pauseHistory, resumeHistory } from "../../lib/historyControl";
import type { TransitionKind } from "../../types";

const TRANSITIONS: TransitionKind[] = ["fade", "dissolve", "slide", "wipe", "zoom", "push", "blur", "spin"];

export default function TransitionsPanel() {
  const project = useEditorStore((s) => s.project);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const updateClip = useEditorStore((s) => s.updateClip);

  const selectedClipId = selectedClipIds[0];
  const selectedClip = project?.tracks.flatMap((t) => t.clips).find((c) => c.id === selectedClipId);

  if (!selectedClip) {
    return <div className="p-4 text-xs text-text-dim text-center mt-6">Select a clip on the timeline to add a transition.</div>;
  }

  function apply(edge: "transitionIn" | "transitionOut", kind: TransitionKind) {
    updateClip(selectedClip!.id, { [edge]: { kind, duration: selectedClip![edge].duration } });
  }

  return (
    <div className="p-3 space-y-4 overflow-y-auto h-full">
      {(["transitionIn", "transitionOut"] as const).map((edge) => (
        <div key={edge}>
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-medium text-text-dim">{edge === "transitionIn" ? "In" : "Out"}</p>
            <span className="text-[10px] text-text-dim">{selectedClip[edge].kind}</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              onClick={() => apply(edge, "none")}
              className={`text-[11px] py-1.5 rounded-md ${selectedClip[edge].kind === "none" ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
            >
              None
            </button>
            {TRANSITIONS.map((t) => (
              <button
                key={t}
                onClick={() => apply(edge, t)}
                className={`text-[11px] py-1.5 rounded-md capitalize ${selectedClip[edge].kind === t ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-[10px] text-text-dim w-14">Duration</span>
            <input
              type="range"
              min={0.1}
              max={2}
              step={0.1}
              value={selectedClip[edge].duration}
              onChange={(e) => updateClip(selectedClip!.id, { [edge]: { ...selectedClip![edge], duration: Number(e.target.value) } })}
              onPointerDown={pauseHistory}
              onPointerUp={resumeHistory}
              className="flex-1"
            />
            <span className="text-[10px] text-text-dim w-8">{selectedClip[edge].duration.toFixed(1)}s</span>
          </div>
        </div>
      ))}
      <p className="text-[10px] text-text-dim leading-relaxed">
        Transitions render as a crossfade/motion blend against the neighboring clip during preview and export.
      </p>
    </div>
  );
}
