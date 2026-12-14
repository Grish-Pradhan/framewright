import { useRef, useState } from "react";
import { UploadCloud, Film, Image as ImageIcon, Music, Trash2, Pencil, Check } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import type { MediaAsset } from "../../types";

function formatDuration(sec: number): string {
  if (!isFinite(sec) || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function MediaThumb({ asset }: { asset: MediaAsset }) {
  if (asset.thumbnail) {
    return <img src={asset.thumbnail} alt="" className="w-full h-full object-cover" draggable={false} />;
  }
  const Icon = asset.type === "audio" ? Music : asset.type === "video" ? Film : ImageIcon;
  return (
    <div className="w-full h-full flex items-center justify-center text-text-dim">
      <Icon size={20} />
    </div>
  );
}

export default function MediaPanel() {
  const project = useEditorStore((s) => s.project);
  const importFiles = useEditorStore((s) => s.importFiles);
  const deleteMedia = useEditorStore((s) => s.deleteMedia);
  const renameMedia = useEditorStore((s) => s.renameMedia);
  const isImporting = useEditorStore((s) => s.isImporting);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");

  if (!project) return null;

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) void importFiles(e.dataTransfer.files);
  }

  return (
    <div className="flex flex-col h-full">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        className={`m-3 rounded-lg border-2 border-dashed p-4 flex flex-col items-center gap-1.5 text-center cursor-pointer transition-colors ${
          dragOver ? "border-accent bg-accent/10" : "border-line hover:border-text-dim"
        }`}
      >
        <UploadCloud size={20} className="text-text-dim" />
        <p className="text-xs text-text-dim">
          {isImporting ? "Importing…" : "Drop video, image, or audio files, or click to browse"}
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="video/*,image/*,audio/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void importFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-3 grid grid-cols-2 gap-2 content-start">
        {project.media.length === 0 && (
          <p className="col-span-2 text-xs text-text-dim text-center mt-6 px-2">
            No media yet. Upload a file to start building your timeline.
          </p>
        )}
        {project.media.map((asset) => (
          <div
            key={asset.id}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData("application/x-framewright-media", asset.id);
              e.dataTransfer.effectAllowed = "copy";
            }}
            className="group relative rounded-md overflow-hidden fw-panel bg-panel-raised cursor-grab active:cursor-grabbing"
          >
            <div className="aspect-video bg-black/40">
              <MediaThumb asset={asset} />
            </div>
            <div className="border-t border-line/70 bg-panel px-2 py-1.5">
              {renamingId === asset.id ? (
                <div className="flex items-center gap-1">
                  <input
                    autoFocus
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        renameMedia(asset.id, draftName || asset.name);
                        setRenamingId(null);
                      }
                    }}
                    className="w-full bg-canvas border border-line rounded px-1 text-[11px] outline-none focus:border-accent"
                  />
                  <button onClick={() => { renameMedia(asset.id, draftName || asset.name); setRenamingId(null); }}>
                    <Check size={12} className="text-accent" />
                  </button>
                </div>
              ) : (
                <p className="text-[11px] font-medium truncate text-text" title={asset.name}>
                  {asset.name}
                </p>
              )}
              <div className="flex items-center justify-between gap-2 mt-0.5 text-[10px] text-text-dim">
                <span className="capitalize">{asset.type}</span>
                <span>{formatDuration(asset.duration)}</span>
              </div>
            </div>
            <div className="absolute top-1 right-1 hidden group-hover:flex gap-1">
              <button
                onClick={() => {
                  setDraftName(asset.name);
                  setRenamingId(asset.id);
                }}
                className="p-1 rounded bg-black/60 hover:bg-black/80 text-text"
                title="Rename"
              >
                <Pencil size={11} />
              </button>
              <button
                onClick={() => deleteMedia(asset.id)}
                className="p-1 rounded bg-black/60 hover:bg-red-500/80 text-text"
                title="Delete"
              >
                <Trash2 size={11} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
