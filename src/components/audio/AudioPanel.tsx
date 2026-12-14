import { useRef, useState } from "react";
import { Mic, Music2, Square, Sparkles } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import { SFX_LIBRARY, renderSfx, type SfxKind } from "../../lib/sfx";

export default function AudioPanel() {
  const project = useEditorStore((s) => s.project);
  const importFiles = useEditorStore((s) => s.importFiles);
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const [generatingSfx, setGeneratingSfx] = useState<SfxKind | null>(null);

  const audioAssets = project?.media.filter((m) => m.type === "audio") ?? [];

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => chunksRef.current.push(e.data);
      recorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        const file = new File([blob], `Voice recording ${new Date().toLocaleTimeString()}.webm`, { type: "audio/webm" });
        await importFiles([file]);
        stream.getTracks().forEach((t) => t.stop());
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
    } catch {
      useEditorStore.getState().pushError("Couldn't access your microphone. Check your browser permissions.");
    }
  }

  function stopRecording() {
    recorderRef.current?.stop();
    setRecording(false);
  }

  async function addSfx(kind: SfxKind) {
    setGeneratingSfx(kind);
    try {
      const blob = await renderSfx(kind);
      const label = SFX_LIBRARY.find((s) => s.kind === kind)!.label;
      const file = new File([blob], `${label}.wav`, { type: "audio/wav" });
      await importFiles([file]);
    } finally {
      setGeneratingSfx(null);
    }
  }

  return (
    <div className="flex flex-col h-full overflow-y-auto p-3 gap-4">
      <div>
        <p className="text-xs font-medium text-text-dim mb-2">Voice</p>
        <button
          onClick={recording ? stopRecording : startRecording}
          className={`w-full flex items-center justify-center gap-2 rounded-md py-2 text-sm font-medium transition-colors ${
            recording ? "bg-red-500/20 text-red-300 hover:bg-red-500/30" : "bg-panel-raised hover:bg-line text-text"
          }`}
        >
          {recording ? <Square size={14} /> : <Mic size={14} />}
          {recording ? "Stop recording" : "Record voice"}
        </button>
      </div>

      <div>
        <p className="text-xs font-medium text-text-dim mb-2 flex items-center gap-1.5">
          <Sparkles size={12} /> Sound effects
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          {SFX_LIBRARY.map((sfx) => (
            <button
              key={sfx.kind}
              onClick={() => addSfx(sfx.kind)}
              disabled={generatingSfx === sfx.kind}
              className="text-xs px-2 py-1.5 rounded-md bg-panel-raised hover:bg-line text-text-dim hover:text-text disabled:opacity-50"
            >
              {generatingSfx === sfx.kind ? "…" : sfx.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-text-dim mb-2">Music &amp; audio ({audioAssets.length})</p>
        <div className="space-y-1.5">
          {audioAssets.length === 0 && (
            <p className="text-xs text-text-dim">Upload music from the Media tab, or record/generate audio above.</p>
          )}
          {audioAssets.map((asset) => (
            <div
              key={asset.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData("application/x-framewright-media", asset.id);
                e.dataTransfer.effectAllowed = "copy";
              }}
              className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-panel-raised cursor-grab active:cursor-grabbing"
            >
              <Music2 size={13} className="text-accent shrink-0" />
              <span className="text-xs truncate flex-1">{asset.name}</span>
              <span className="text-[10px] text-text-dim">{Math.round(asset.duration)}s</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
