import { Trash2, Wand2 } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import { EFFECT_LABELS } from "../../lib/effects";
import type { EffectKind } from "../../types";
import { newId } from "../../lib/id";

const EFFECT_KINDS: EffectKind[] = ["blur", "glow", "shake", "zoom", "rgbSplit", "vhs", "filmGrain", "glitch", "motionBlur", "flash", "noise"];

export default function EffectsPanel() {
  const project = useEditorStore((s) => s.project);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const addEffect = useEditorStore((s) => s.addEffect);
  const removeEffect = useEditorStore((s) => s.removeEffect);

  const selectedClipId = selectedClipIds[0];
  const selectedClip = project?.tracks.flatMap((t) => t.clips).find((c) => c.id === selectedClipId);

  if (!selectedClip) {
    return (
      <div className="p-4 text-xs text-text-dim text-center mt-6">
        Select a video, image, or overlay clip on the timeline to add effects to it.
      </div>
    );
  }

  return (
    <div className="p-3 overflow-y-auto h-full">
      <p className="text-xs text-text-dim mb-2">Effects apply to “{selectedClip.label ?? "selected clip"}”. Tune intensity in Properties.</p>
      {selectedClip.effects.length > 0 && (
        <div className="mb-3 rounded-md bg-panel-raised p-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-text-dim mb-1.5">Applied here</p>
          <div className="space-y-1">
            {selectedClip.effects.map((effect) => (
              <div key={effect.id} className="flex items-center gap-1.5 text-[11px]">
                <Wand2 size={11} className="text-signal" />
                <span className="flex-1">{EFFECT_LABELS[effect.kind]}</span>
                <span className="text-[10px] text-text-dim">{effect.intensity}%</span>
                <button
                  onClick={() => removeEffect(selectedClip.id, effect.id)}
                  className="p-0.5 text-text-dim hover:text-red-400"
                  title={`Remove ${EFFECT_LABELS[effect.kind]}`}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-1.5">
        {EFFECT_KINDS.map((kind) => (
          <button
            key={kind}
            onClick={() => addEffect(selectedClip.id, { id: newId(), kind, intensity: 50 })}
            className="flex items-center gap-2 px-2.5 py-2 rounded-md bg-panel-raised hover:bg-line text-left transition-colors"
          >
            <Wand2 size={13} className="text-accent shrink-0" />
            <span className="text-xs">{EFFECT_LABELS[kind]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
