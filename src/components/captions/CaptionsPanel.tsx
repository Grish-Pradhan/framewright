import { useEffect, useRef, useState } from "react";
import { Plus, Upload, Download, Trash2, CaptionsIcon, Mic, Square } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import { parseSrt, toSrt } from "../../lib/srt";

interface SpeechRecognitionResultItem {
  isFinal: boolean;
  [index: number]: { transcript: string };
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: { [index: number]: SpeechRecognitionResultItem; length: number };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1);
  return `${m}:${s.padStart(4, "0")}`;
}

export default function CaptionsPanel() {
  const project = useEditorStore((s) => s.project);
  const playhead = useEditorStore((s) => s.playhead);
  const addCaptionCue = useEditorStore((s) => s.addCaptionCue);
  const updateCaption = useEditorStore((s) => s.updateCaption);
  const deleteCaption = useEditorStore((s) => s.deleteCaption);
  const setCaptions = useEditorStore((s) => s.setCaptions);
  const setPlayhead = useEditorStore((s) => s.setPlayhead);
  const pushError = useEditorStore((s) => s.pushError);
  const fileRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const listeningRef = useRef(false);
  const captionStartRef = useRef(playhead);
  const captionClockStartRef = useRef(0);
  const lastAutoCaptionEndRef = useRef(playhead);
  const [isListening, setIsListening] = useState(false);

  useEffect(() => {
    return () => {
      listeningRef.current = false;
      recognitionRef.current?.stop();
    };
  }, []);

  if (!project) return null;
  const cues = [...project.captions].sort((a, b) => a.start - b.start);

  function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    file.text().then((text) => {
      try {
        const parsed = parseSrt(text);
        if (parsed.length === 0) throw new Error("empty");
        setCaptions([...project!.captions, ...parsed]);
      } catch {
        pushError("Couldn't parse that .srt file. Check the formatting and try again.");
      }
    });
    e.target.value = "";
  }

  function handleExport() {
    const blob = new Blob([toSrt(project!.captions)], { type: "application/x-subrip" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project!.name}.srt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function stopAutoCaptions() {
    listeningRef.current = false;
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setIsListening(false);
  }

  function startAutoCaptions() {
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) {
      pushError("Automatic captions need Chrome or Edge speech recognition support.");
      return;
    }

    const recognition = new Recognition();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = navigator.language || "en-US";
    captionStartRef.current = playhead;
    captionClockStartRef.current = Date.now() / 1000;
    lastAutoCaptionEndRef.current = playhead;
    listeningRef.current = true;
    recognitionRef.current = recognition;
    recognition.onresult = (event) => {
      const now = captionStartRef.current + (Date.now() / 1000 - captionClockStartRef.current);
      const newCues = [];
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (!result.isFinal) continue;
        const text = result[0]?.transcript.trim();
        if (!text) continue;
        const start = lastAutoCaptionEndRef.current;
        const end = Math.max(start + 0.8, now);
        newCues.push({ start, end, text });
        lastAutoCaptionEndRef.current = end;
      }
      if (newCues.length > 0) {
        const current = useEditorStore.getState().project?.captions ?? [];
        setCaptions([
          ...current,
          ...newCues.map((cue) => ({
            id: crypto.randomUUID(),
            ...cue,
            style: {
              fontFamily: "Inter",
              fontSize: 32,
              color: "#ffffff",
              backgroundColor: "rgba(0,0,0,0.6)",
              position: "bottom" as const,
            },
          })),
        ]);
      }
    };
    recognition.onerror = (event) => {
      if (event.error !== "aborted") pushError(`Automatic captions stopped: ${event.error}.`);
      stopAutoCaptions();
    };
    recognition.onend = () => {
      if (!listeningRef.current) return;
      try {
        recognition.start();
      } catch {
        stopAutoCaptions();
      }
    };
    try {
      recognition.start();
      setIsListening(true);
    } catch {
      stopAutoCaptions();
      pushError("Couldn't start automatic captions. Check your microphone permission.");
    }
  }

  return (
    <div className="flex flex-col h-full">
      <div className="p-3 border-b border-line space-y-2">
        <button
          onClick={() => addCaptionCue(playhead, playhead + 2, "New caption")}
          className="w-full flex items-center justify-center gap-2 rounded-md bg-accent hover:bg-accent/90 text-white text-sm font-medium py-2"
        >
          <Plus size={14} /> Add caption at playhead
        </button>
        <div className="flex gap-2">
          <button
            onClick={() => fileRef.current?.click()}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-md bg-panel-raised hover:bg-line text-xs py-1.5"
          >
            <Upload size={12} /> Import .srt
          </button>
          <button
            onClick={handleExport}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-md bg-panel-raised hover:bg-line text-xs py-1.5"
          >
            <Download size={12} /> Export .srt
          </button>
        </div>
        <button
          onClick={isListening ? stopAutoCaptions : startAutoCaptions}
          className={`w-full flex items-center justify-center gap-2 rounded-md text-xs py-1.5 ${isListening ? "bg-red-500/20 text-red-300 hover:bg-red-500/30" : "bg-panel-raised hover:bg-line"}`}
        >
          {isListening ? <Square size={12} /> : <Mic size={12} />}
          {isListening ? "Stop auto captions" : "Auto captions (microphone)"}
        </button>
        <input ref={fileRef} type="file" accept=".srt" className="hidden" onChange={handleImport} />
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {cues.length === 0 && (
          <p className="text-xs text-text-dim text-center mt-6 flex flex-col items-center gap-2">
            <CaptionsIcon size={20} />
            No captions yet.
          </p>
        )}
        {cues.map((cue) => (
          <div key={cue.id} className="fw-panel bg-panel-raised rounded-md p-2 space-y-1.5">
            <textarea
              value={cue.text}
              onChange={(e) => updateCaption(cue.id, { text: e.target.value })}
              rows={2}
              className="w-full bg-canvas border border-line rounded px-2 py-1 text-xs outline-none focus:border-accent resize-none"
            />
            <div className="flex items-center gap-1.5 text-[10px] text-text-dim">
              <button onClick={() => setPlayhead(cue.start)} className="hover:text-accent underline decoration-dotted">
                {formatTime(cue.start)}
              </button>
              <input
                type="number"
                step={0.1}
                value={Number(cue.start.toFixed(2))}
                onChange={(e) => updateCaption(cue.id, { start: Number(e.target.value) })}
                className="w-14 bg-canvas border border-line rounded px-1 py-0.5"
              />
              <span>→</span>
              <input
                type="number"
                step={0.1}
                value={Number(cue.end.toFixed(2))}
                onChange={(e) => updateCaption(cue.id, { end: Number(e.target.value) })}
                className="w-14 bg-canvas border border-line rounded px-1 py-0.5"
              />
              <select
                value={cue.style.position}
                onChange={(e) => updateCaption(cue.id, { style: { ...cue.style, position: e.target.value as "top" | "bottom" | "middle" } })}
                className="bg-canvas border border-line rounded px-1 py-0.5 ml-auto"
              >
                <option value="bottom">Bottom</option>
                <option value="middle">Middle</option>
                <option value="top">Top</option>
              </select>
              <button onClick={() => deleteCaption(cue.id)} className="text-text-dim hover:text-red-400">
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
