import { Type } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import { DEFAULT_TEXT_STYLE } from "../../types";

const PRESETS: { label: string; sample: string; fontSize: number; bold: boolean }[] = [
  { label: "Heading", sample: "Add a heading", fontSize: 64, bold: true },
  { label: "Subheading", sample: "Add a subheading", fontSize: 40, bold: false },
  { label: "Body text", sample: "Add body text", fontSize: 28, bold: false },
  { label: "Caption style", sample: "Add a caption", fontSize: 24, bold: false },
];

export default function TextPanel() {
  const project = useEditorStore((s) => s.project);
  const playhead = useEditorStore((s) => s.playhead);
  const addTextClip = useEditorStore((s) => s.addTextClip);
  const updateClip = useEditorStore((s) => s.updateClip);
  const setSelection = useEditorStore((s) => s.setSelection);
  const addTrack = useEditorStore((s) => s.addTrack);

  function handleAdd(preset: (typeof PRESETS)[number]) {
    if (!project) return;
    let track = project.tracks.find((t) => t.type === "text");
    const trackId = track?.id ?? addTrack("text");
    const clipId = addTextClip(trackId, playhead);
    updateClip(clipId, {
      text: { ...DEFAULT_TEXT_STYLE, content: preset.sample, fontSize: preset.fontSize, bold: preset.bold },
    });
    setSelection([clipId]);
  }

  return (
    <div className="p-3 space-y-2">
      <p className="text-xs text-text-dim mb-1">Click to add text at the playhead. Drag it on the timeline to move it.</p>
      {PRESETS.map((preset) => (
        <button
          key={preset.label}
          onClick={() => handleAdd(preset)}
          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md bg-panel-raised hover:bg-line text-left transition-colors"
        >
          <Type size={14} className="text-accent shrink-0" />
          <span className="text-sm" style={{ fontWeight: preset.bold ? 700 : 500 }}>
            {preset.label}
          </span>
        </button>
      ))}
    </div>
  );
}
