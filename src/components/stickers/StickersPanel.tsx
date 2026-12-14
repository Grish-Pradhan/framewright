import { useRef, useState } from "react";
import { useEditorStore } from "../../store/projectStore";

const EMOJI = ["😀", "😂", "😍", "🔥", "🎉", "👍", "❤️", "⭐", "✨", "💯", "😎", "🤔", "👀", "🙌", "😢", "🎬"];
const SHAPES: { id: string; label: string }[] = [
  { id: "circle", label: "Circle" },
  { id: "square", label: "Square" },
  { id: "triangle", label: "Triangle" },
  { id: "star", label: "Star" },
];

export default function StickersPanel() {
  const project = useEditorStore((s) => s.project);
  const playhead = useEditorStore((s) => s.playhead);
  const addTrack = useEditorStore((s) => s.addTrack);
  const addStickerClip = useEditorStore((s) => s.addStickerClip);
  const setSelection = useEditorStore((s) => s.setSelection);
  const importFiles = useEditorStore((s) => s.importFiles);
  const addMediaClipToTrack = useEditorStore((s) => s.addMediaClipToTrack);
  const fileRef = useRef<HTMLInputElement>(null);
  const [shapeColor, setShapeColor] = useState("#6e5bff");

  function overlayTrackId(): string {
    const existing = project?.tracks.find((t) => t.type === "overlay");
    return existing?.id ?? addTrack("overlay");
  }

  function addSticker(kind: "emoji" | "shape", value: string) {
    const trackId = overlayTrackId();
    const clipId = addStickerClip(trackId, playhead, { kind, value, color: kind === "shape" ? shapeColor : undefined });
    setSelection([clipId]);
  }

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    await importFiles([file]);
    const media = useEditorStore.getState().project?.media;
    const asset = media?.[media.length - 1];
    if (asset) {
      const trackId = overlayTrackId();
      const clipId = addMediaClipToTrack(asset.id, trackId, playhead);
      if (clipId) setSelection([clipId]);
    }
    e.target.value = "";
  }

  return (
    <div className="p-3 space-y-4 overflow-y-auto h-full">
      <div>
        <p className="text-xs font-medium text-text-dim mb-2">Emoji</p>
        <div className="grid grid-cols-6 gap-1">
          {EMOJI.map((e) => (
            <button
              key={e}
              onClick={() => addSticker("emoji", e)}
              className="text-xl aspect-square flex items-center justify-center rounded-md hover:bg-panel-raised"
            >
              {e}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-text-dim mb-2">Shapes</p>
        <label className="flex items-center gap-2 mb-2 text-[11px] text-text-dim">
          Color
          <input type="color" value={shapeColor} onChange={(e) => setShapeColor(e.target.value)} className="w-8 h-6 rounded bg-transparent" />
          <span className="font-mono text-[10px]">{shapeColor}</span>
        </label>
        <div className="grid grid-cols-4 gap-1.5">
          {SHAPES.map((shape) => (
            <button
              key={shape.id}
              onClick={() => addSticker("shape", shape.id)}
              className="flex flex-col items-center gap-1 py-2 rounded-md bg-panel-raised hover:bg-line"
              title={shape.label}
            >
              <ShapePreview id={shape.id} color={shapeColor} />
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-text-dim mb-2">Image overlay</p>
        <button
          onClick={() => fileRef.current?.click()}
          className="w-full rounded-md border border-dashed border-line hover:border-text-dim text-xs text-text-dim py-3"
        >
          Upload a transparent PNG
        </button>
        <input ref={fileRef} type="file" accept="image/png,image/webp" className="hidden" onChange={handleImageUpload} />
      </div>
    </div>
  );
}

function ShapePreview({ id, color }: { id: string; color: string }) {
  const common = "w-5 h-5";
  if (id === "circle") return <div className={`${common} rounded-full`} style={{ backgroundColor: color }} />;
  if (id === "square") return <div className={common} style={{ backgroundColor: color }} />;
  if (id === "triangle")
    return (
      <div
        className="w-0 h-0"
        style={{ borderLeft: "10px solid transparent", borderRight: "10px solid transparent", borderBottom: `18px solid ${color}` }}
      />
    );
  return <span className="text-lg leading-none" style={{ color }}>★</span>;
}
