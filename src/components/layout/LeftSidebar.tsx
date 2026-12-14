import { Film, Music, Type, Captions, Smile, Wand2, ArrowLeftRight } from "lucide-react";
import { useRef, useState } from "react";
import { useEditorStore, type LeftTab } from "../../store/projectStore";
import MediaPanel from "../media/MediaPanel";
import AudioPanel from "../audio/AudioPanel";
import TextPanel from "../text/TextPanel";
import CaptionsPanel from "../captions/CaptionsPanel";
import StickersPanel from "../stickers/StickersPanel";
import EffectsPanel from "../effects/EffectsPanel";
import TransitionsPanel from "../effects/TransitionsPanel";

const TABS: { id: LeftTab; label: string; icon: typeof Film }[] = [
  { id: "media", label: "Media", icon: Film },
  { id: "audio", label: "Audio", icon: Music },
  { id: "text", label: "Text", icon: Type },
  { id: "captions", label: "Captions", icon: Captions },
  { id: "stickers", label: "Stickers", icon: Smile },
  { id: "effects", label: "Effects", icon: Wand2 },
  { id: "transitions", label: "Transitions", icon: ArrowLeftRight },
];

export default function LeftSidebar() {
  const activeTab = useEditorStore((s) => s.activeLeftTab);
  const setActiveLeftTab = useEditorStore((s) => s.setActiveLeftTab);
  const [panelWidth, setPanelWidth] = useState(288);
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);

  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    resizeRef.current = { startX: e.clientX, startWidth: panelWidth };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function resize(e: React.PointerEvent<HTMLDivElement>) {
    const start = resizeRef.current;
    if (!start) return;
    setPanelWidth(Math.min(440, Math.max(220, start.startWidth + e.clientX - start.startX)));
  }

  function endResize() {
    resizeRef.current = null;
  }

  return (
    <div className="relative flex h-full shrink-0" style={{ width: 64 + panelWidth }}>
      <div className="w-16 flex flex-col items-center gap-1 py-3 border-r border-line bg-panel shrink-0 overflow-y-auto overflow-x-hidden">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setActiveLeftTab(id)}
            className={`w-14 flex flex-col items-center gap-1 py-2 rounded-lg text-[10px] transition-colors ${
              activeTab === id ? "bg-accent-soft text-accent" : "text-text-dim hover:text-text hover:bg-panel-raised"
            }`}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </div>
      <div className="shrink-0 fw-panel border-r border-line overflow-hidden" style={{ width: panelWidth }}>
        {activeTab === "media" && <MediaPanel />}
        {activeTab === "audio" && <AudioPanel />}
        {activeTab === "text" && <TextPanel />}
        {activeTab === "captions" && <CaptionsPanel />}
        {activeTab === "stickers" && <StickersPanel />}
        {activeTab === "effects" && <EffectsPanel />}
        {activeTab === "transitions" && <TransitionsPanel />}
      </div>
      <div
        onPointerDown={startResize}
        onPointerMove={resize}
        onPointerUp={endResize}
        className="absolute right-0 top-0 bottom-0 z-30 w-1 cursor-col-resize bg-transparent hover:bg-accent/60 touch-none transition-colors"
        title="Drag to resize tools panel"
      />
    </div>
  );
}
