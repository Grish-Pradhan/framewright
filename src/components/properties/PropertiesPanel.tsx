import { useRef, useState } from "react";
import { RotateCw, FlipHorizontal2, FlipVertical2, Trash2, Copy, Diamond, RotateCcw } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";
import { FILTER_PRESETS } from "../../lib/filters";
import { EFFECT_LABELS } from "../../lib/effects";
import { computeCenteredCrop } from "../../lib/crop";
import { pauseHistory, resumeHistory } from "../../lib/historyControl";
import { DEFAULT_FILTERS, type FilterPreset, type FilterSettings } from "../../types";

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4];
const ASPECTS = ["free", "16:9", "9:16", "1:1", "4:5"] as const;
const FONT_OPTIONS = [
  "Inter",
  "Space Grotesk",
  "Manrope",
  "DM Sans",
  "Bebas Neue",
  "Playfair Display",
  "Merriweather",
  "IBM Plex Mono",
] as const;
const TEXT_ANIMATIONS = ["none", "fade", "slide", "slideUp", "slideDown", "pop", "zoom", "rotate", "flip", "blur", "typewriter", "bounce"] as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-line px-3 py-3">
      <p className="text-[11px] font-semibold text-text-dim uppercase tracking-wide mb-2.5">{title}</p>
      {children}
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  unit = "",
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  unit?: string;
}) {
  return (
    <div className="flex items-center gap-2 mb-2">
      <span className="text-[11px] text-text-dim w-20 shrink-0">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerDown={pauseHistory}
        onPointerUp={resumeHistory}
        className="flex-1"
      />
      <span className="text-[11px] text-text-dim w-10 text-right shrink-0">
        {Math.round(value)}
        {unit}
      </span>
    </div>
  );
}

export default function PropertiesPanel() {
  const project = useEditorStore((s) => s.project);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const playhead = useEditorStore((s) => s.playhead);
  const setPlayhead = useEditorStore((s) => s.setPlayhead);
  const setPlaying = useEditorStore((s) => s.setPlaying);
  const updateClip = useEditorStore((s) => s.updateClip);
  const deleteClip = useEditorStore((s) => s.deleteClip);
  const duplicateClip = useEditorStore((s) => s.duplicateClip);
  const setFilterPreset = useEditorStore((s) => s.setFilterPreset);
  const setAspectRatio = useEditorStore((s) => s.setAspectRatio);
  const updateEffect = useEditorStore((s) => s.updateEffect);
  const removeEffect = useEditorStore((s) => s.removeEffect);
  const addKeyframeAt = useEditorStore((s) => s.addKeyframeAt);
  const deleteKeyframe = useEditorStore((s) => s.deleteKeyframe);
  const [panelWidth, setPanelWidth] = useState(288);
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);

  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    resizeRef.current = { startX: e.clientX, startWidth: panelWidth };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function resize(e: React.PointerEvent<HTMLDivElement>) {
    const start = resizeRef.current;
    if (!start) return;
    setPanelWidth(Math.min(440, Math.max(240, start.startWidth - (e.clientX - start.startX))));
  }

  function endResize() {
    resizeRef.current = null;
  }

  const clipId = selectedClipIds[0];
  const found = project?.tracks.flatMap((t) => t.clips.map((c) => ({ track: t, clip: c }))).find((x) => x.clip.id === clipId);

  if (!found) {
    return (
      <aside className="relative shrink-0 fw-panel border-l border-line overflow-y-auto flex flex-col" style={{ width: panelWidth }}>
        <div onPointerDown={startResize} onPointerMove={resize} onPointerUp={endResize} className="absolute left-0 top-0 bottom-0 z-30 w-1 cursor-col-resize hover:bg-accent/60 touch-none transition-colors" title="Drag to resize inspector" />
        <div className="flex-1 flex items-center justify-center p-6 text-center">
          <p className="text-xs text-text-dim">Select a clip on the timeline to edit its properties.</p>
        </div>
      </aside>
    );
  }

  const { clip, track } = found;
  const localTime = Math.min(clip.duration, Math.max(0, playhead - clip.start));
  const isMedia = !!clip.mediaId && track.type !== "audio";
  const isAudioLike = track.type === "audio" || (clip.mediaId && project?.media.find((m) => m.id === clip.mediaId)?.type === "video");

  function patchFilters(patch: Partial<FilterSettings>) {
    updateClip(clip.id, { filters: { ...clip.filters, ...patch }, filterPreset: "none" });
  }

  return (
    <aside className="relative shrink-0 fw-panel border-l border-line overflow-y-auto flex flex-col" style={{ width: panelWidth }}>
      <div onPointerDown={startResize} onPointerMove={resize} onPointerUp={endResize} className="absolute left-0 top-0 bottom-0 z-30 w-1 cursor-col-resize hover:bg-accent/60 touch-none transition-colors" title="Drag to resize inspector" />
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-line">
        <p className="text-sm font-medium truncate">{clip.label ?? "Clip"}</p>
        <div className="flex gap-1">
          <button
            onClick={() => {
              setPlaying(false);
              setPlayhead(clip.start);
            }}
            className="p-1.5 rounded hover:bg-panel-raised text-text-dim hover:text-text"
            title="Reset clip to beginning"
          >
            <RotateCcw size={14} />
          </button>
          <button onClick={() => duplicateClip(clip.id)} className="p-1.5 rounded hover:bg-panel-raised text-text-dim hover:text-text" title="Duplicate (Ctrl+D)">
            <Copy size={14} />
          </button>
          <button onClick={() => deleteClip(clip.id)} className="p-1.5 rounded hover:bg-panel-raised text-text-dim hover:text-red-400" title="Delete">
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      <Section title="Transform">
        <Slider label="Position X" value={clip.transform.x * 100} min={0} max={100} onChange={(v) => updateClip(clip.id, { transform: { ...clip.transform, x: v / 100 } })} unit="%" />
        <Slider label="Position Y" value={clip.transform.y * 100} min={0} max={100} onChange={(v) => updateClip(clip.id, { transform: { ...clip.transform, y: v / 100 } })} unit="%" />
        <Slider label="Scale" value={clip.transform.scale * 100} min={10} max={300} onChange={(v) => updateClip(clip.id, { transform: { ...clip.transform, scale: v / 100 } })} unit="%" />
        <Slider label="Rotation" value={clip.transform.rotation} min={-180} max={180} onChange={(v) => updateClip(clip.id, { transform: { ...clip.transform, rotation: v } })} unit="°" />
        <Slider label="Transparency" value={(1 - clip.transform.opacity) * 100} min={0} max={100} onChange={(v) => updateClip(clip.id, { transform: { ...clip.transform, opacity: 1 - v / 100 } })} unit="%" />
        {isMedia && (
          <div className="flex gap-1.5 mt-2">
            <button
              onClick={() => updateClip(clip.id, { flipH: !clip.flipH })}
              className={`flex-1 flex items-center justify-center gap-1 text-[11px] py-1.5 rounded-md ${clip.flipH ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
            >
              <FlipHorizontal2 size={12} /> Flip H
            </button>
            <button
              onClick={() => updateClip(clip.id, { flipV: !clip.flipV })}
              className={`flex-1 flex items-center justify-center gap-1 text-[11px] py-1.5 rounded-md ${clip.flipV ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
            >
              <FlipVertical2 size={12} /> Flip V
            </button>
            <button
              onClick={() => updateClip(clip.id, { transform: { ...clip.transform, rotation: (clip.transform.rotation + 90) % 360 } })}
              className="flex-1 flex items-center justify-center gap-1 text-[11px] py-1.5 rounded-md bg-panel-raised hover:bg-line"
            >
              <RotateCw size={12} /> +90°
            </button>
          </div>
        )}
      </Section>

      {isMedia && (
        <Section title="Crop">
          <div className="grid grid-cols-3 gap-1.5 mb-2">
            {ASPECTS.map((a) => (
              <button
                key={a}
                onClick={() => {
                  const asset = project?.media.find((m) => m.id === clip.mediaId);
                  const rect = computeCenteredCrop(asset?.width ?? 0, asset?.height ?? 0, a);
                  updateClip(clip.id, { crop: { enabled: a !== "free", aspect: a, ...rect } });
                }}
                className={`text-[10px] py-1.5 rounded-md ${clip.crop.aspect === a ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
              >
                {a}
              </button>
            ))}
          </div>
          {clip.crop.enabled && (
            <>
              <Slider
                label="Pan X"
                value={clip.crop.x * 100}
                min={0}
                max={Math.max(0, (1 - clip.crop.width) * 100)}
                onChange={(v) => updateClip(clip.id, { crop: { ...clip.crop, x: v / 100 } })}
                unit="%"
              />
              <Slider
                label="Pan Y"
                value={clip.crop.y * 100}
                min={0}
                max={Math.max(0, (1 - clip.crop.height) * 100)}
                onChange={(v) => updateClip(clip.id, { crop: { ...clip.crop, y: v / 100 } })}
                unit="%"
              />
              <p className="text-[10px] text-text-dim">Pan repositions the crop window within the source frame.</p>
            </>
          )}
          <button
            onClick={() => {
              const asset = project?.media.find((m) => m.id === clip.mediaId);
              const rect = computeCenteredCrop(asset?.width ?? 0, asset?.height ?? 0, "9:16");
              setAspectRatio("9:16");
              updateClip(clip.id, { crop: { enabled: true, aspect: "9:16", ...rect } });
            }}
            className="w-full text-[11px] py-1.5 rounded-md bg-panel-raised hover:bg-line mt-1"
          >
            Auto-reframe for vertical
          </button>
        </Section>
      )}

      {isMedia && (
        <Section title="Background removal">
          <p className="text-[10px] text-text-dim mb-2">Color-key removal for green-screen footage.</p>
          <div className="flex items-center gap-2 mb-2">
            <input
              type="color"
              value={clip.chromaKey?.color ?? "#00ff00"}
              onChange={(e) => updateClip(clip.id, { chromaKey: { ...(clip.chromaKey ?? { enabled: false, tolerance: 90, softness: 30 }), color: e.target.value } })}
              className="w-8 h-6 rounded bg-transparent"
            />
            <button
              onClick={() => updateClip(clip.id, { chromaKey: { ...(clip.chromaKey ?? { color: "#00ff00", tolerance: 90, softness: 30 }), enabled: !clip.chromaKey?.enabled } })}
              className={`flex-1 text-[11px] py-1.5 rounded-md ${clip.chromaKey?.enabled ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
            >
              {clip.chromaKey?.enabled ? "Removal enabled" : "Remove background"}
            </button>
          </div>
          {clip.chromaKey?.enabled && (
            <>
              <Slider label="Tolerance" value={clip.chromaKey.tolerance} min={0} max={255} onChange={(v) => updateClip(clip.id, { chromaKey: { ...clip.chromaKey!, tolerance: v } })} />
              <Slider label="Softness" value={clip.chromaKey.softness} min={0} max={255} onChange={(v) => updateClip(clip.id, { chromaKey: { ...clip.chromaKey!, softness: v } })} />
            </>
          )}
        </Section>
      )}

      {isMedia && (
        <Section title="Mask">
          <div className="flex gap-1.5 mb-2">
            {(["rectangle", "circle"] as const).map((shape) => (
              <button
                key={shape}
                onClick={() => updateClip(clip.id, { mask: { ...(clip.mask ?? { enabled: false, x: 0, y: 0, width: 1, height: 1 }), shape } })}
                className={`flex-1 text-[11px] py-1.5 rounded-md capitalize ${clip.mask?.shape === shape ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
              >
                {shape}
              </button>
            ))}
          </div>
          <button
            onClick={() => updateClip(clip.id, { mask: { ...(clip.mask ?? { shape: "rectangle", x: 0, y: 0, width: 1, height: 1 }), enabled: !clip.mask?.enabled } })}
            className={`w-full text-[11px] py-1.5 rounded-md ${clip.mask?.enabled ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
          >
            {clip.mask?.enabled ? "Mask enabled" : "Enable mask"}
          </button>
          {clip.mask?.enabled && (
            <div className="mt-2">
              <Slider label="Width" value={clip.mask.width * 100} min={10} max={100} onChange={(v) => updateClip(clip.id, { mask: { ...clip.mask!, width: v / 100 } })} unit="%" />
              <Slider label="Height" value={clip.mask.height * 100} min={10} max={100} onChange={(v) => updateClip(clip.id, { mask: { ...clip.mask!, height: v / 100 } })} unit="%" />
            </div>
          )}
        </Section>
      )}

      {clip.sticker?.kind === "shape" && (
        <Section title="Shape color">
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={clip.sticker.color ?? "#6e5bff"}
              onChange={(e) => updateClip(clip.id, { sticker: { ...clip.sticker!, color: e.target.value } })}
              className="w-9 h-7 rounded bg-transparent"
            />
            <span className="text-[11px] text-text-dim">Change the selected shape color.</span>
          </div>
        </Section>
      )}

      {isMedia && (
        <Section title="Filters">
          <div className="grid grid-cols-3 gap-1.5 mb-3">
            {(Object.keys(FILTER_PRESETS) as FilterPreset[]).map((p) => (
              <button
                key={p}
                onClick={() => setFilterPreset(clip.id, p)}
                className={`text-[10px] py-1.5 rounded-md capitalize truncate px-1 ${clip.filterPreset === p ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
              >
                {p === "blackAndWhite" ? "B&W" : p}
              </button>
            ))}
          </div>
          <Slider label="Brightness" value={clip.filters.brightness} min={-100} max={100} onChange={(v) => patchFilters({ brightness: v })} />
          <Slider label="Contrast" value={clip.filters.contrast} min={-100} max={100} onChange={(v) => patchFilters({ contrast: v })} />
          <Slider label="Saturation" value={clip.filters.saturation} min={-100} max={100} onChange={(v) => patchFilters({ saturation: v })} />
          <Slider label="Exposure" value={clip.filters.exposure} min={-100} max={100} onChange={(v) => patchFilters({ exposure: v })} />
          <Slider label="Temperature" value={clip.filters.temperature} min={-100} max={100} onChange={(v) => patchFilters({ temperature: v })} />
          <Slider label="Tint" value={clip.filters.tint} min={-100} max={100} onChange={(v) => patchFilters({ tint: v })} />
          <Slider label="Blur" value={clip.filters.blur} min={0} max={20} onChange={(v) => patchFilters({ blur: v })} unit="px" />
          <Slider label="Sharpen" value={clip.filters.sharpen} min={0} max={100} onChange={(v) => patchFilters({ sharpen: v })} />
          <Slider label="Grayscale" value={clip.filters.grayscale} min={0} max={100} onChange={(v) => patchFilters({ grayscale: v })} />
          <Slider label="Sepia" value={clip.filters.sepia} min={0} max={100} onChange={(v) => patchFilters({ sepia: v })} />
          <Slider label="Vignette" value={clip.filters.vignette} min={0} max={100} onChange={(v) => patchFilters({ vignette: v })} />
          <button onClick={() => updateClip(clip.id, { filters: { ...DEFAULT_FILTERS }, filterPreset: "none" })} className="text-[10px] text-text-dim hover:text-text underline decoration-dotted mt-1">
            Reset filters
          </button>
        </Section>
      )}

      {clip.effects.length > 0 && (
        <Section title="Effects">
          {clip.effects.map((fx) => (
            <div key={fx.id} className="mb-2.5">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px]">{EFFECT_LABELS[fx.kind]}</span>
                <button onClick={() => removeEffect(clip.id, fx.id)} className="text-text-dim hover:text-red-400">
                  <Trash2 size={11} />
                </button>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={fx.intensity}
                onChange={(e) => updateEffect(clip.id, fx.id, { intensity: Number(e.target.value) })}
                onPointerDown={pauseHistory}
                onPointerUp={resumeHistory}
                className="w-full"
              />
            </div>
          ))}
        </Section>
      )}

      <Section title="Animation / Keyframes">
        <p className="text-[10px] text-text-dim mb-2">
          Playhead at {localTime.toFixed(2)}s into this clip. Add a keyframe to capture position, scale, rotation and opacity at this moment.
        </p>
        <div className="flex items-center gap-2 mb-2">
          <input
            type="range"
            min={0}
            max={Math.max(0.1, clip.duration)}
            step={0.01}
            value={localTime}
            onChange={(e) => {
              setPlaying(false);
              setPlayhead(clip.start + Number(e.target.value));
            }}
            className="flex-1"
            aria-label="Animation time"
          />
          <input
            type="number"
            min={0}
            max={clip.duration}
            step={0.01}
            value={localTime.toFixed(2)}
            onChange={(e) => {
              const next = Math.min(clip.duration, Math.max(0, Number(e.target.value) || 0));
              setPlaying(false);
              setPlayhead(clip.start + next);
            }}
            className="w-16 bg-canvas border border-line rounded-md px-1.5 py-1 text-[10px] text-right tabular-nums outline-none focus:border-accent"
            aria-label="Animation time in seconds"
          />
          <span className="text-[10px] text-text-dim">s</span>
        </div>
        <button
          onClick={() =>
            addKeyframeAt(clip.id, localTime, {
              x: clip.transform.x,
              y: clip.transform.y,
              scale: clip.transform.scale,
              rotation: clip.transform.rotation,
              opacity: clip.transform.opacity,
            })
          }
          className="w-full flex items-center justify-center gap-1.5 text-[11px] py-1.5 rounded-md bg-panel-raised hover:bg-line mb-2"
        >
          <Diamond size={11} className="text-signal" /> Add keyframe here
        </button>
        {clip.keyframes.length > 0 && (
          <div className="space-y-1">
            {[...clip.keyframes]
              .sort((a, b) => a.time - b.time)
              .map((kf) => (
                <div key={kf.id} className="flex items-center justify-between text-[10px] bg-panel-raised rounded px-2 py-1">
                  <button onClick={() => { setPlaying(false); setPlayhead(clip.start + kf.time); }} className="text-left text-accent hover:text-text tabular-nums">
                    t = {kf.time.toFixed(2)}s
                  </button>
                  <button onClick={() => deleteKeyframe(clip.id, kf.id)} className="text-text-dim hover:text-red-400">
                    <Trash2 size={10} />
                  </button>
                </div>
              ))}
          </div>
        )}
      </Section>

      {isMedia && (
        <Section title="Speed">
          <div className="grid grid-cols-4 gap-1.5 mb-2">
            {SPEEDS.map((sp) => (
              <button
                key={sp}
                onClick={() => updateClip(clip.id, { speed: sp })}
                className={`text-[10px] py-1.5 rounded-md ${clip.speed === sp ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
              >
                {sp}x
              </button>
            ))}
          </div>
          <Slider label="Custom" value={clip.speed * 100} min={10} max={400} onChange={(v) => updateClip(clip.id, { speed: v / 100 })} unit="%" />
        </Section>
      )}

      {isAudioLike && (
        <Section title="Audio">
          <Slider label="Volume" value={clip.volume * 100} min={0} max={200} onChange={(v) => updateClip(clip.id, { volume: v / 100 })} unit="%" />
          <Slider label="Fade in" value={clip.fadeIn} min={0} max={Math.min(5, clip.duration)} step={0.1} onChange={(v) => updateClip(clip.id, { fadeIn: v })} unit="s" />
          <Slider label="Fade out" value={clip.fadeOut} min={0} max={Math.min(5, clip.duration)} step={0.1} onChange={(v) => updateClip(clip.id, { fadeOut: v })} unit="s" />
          <button
            onClick={() => updateClip(clip.id, { muted: !clip.muted })}
            className={`w-full text-[11px] py-1.5 rounded-md mt-1 ${clip.muted ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
          >
            {clip.muted ? "Muted" : "Mute clip"}
          </button>
        </Section>
      )}

      {clip.text && <TextProperties clipId={clip.id} />}
    </aside>
  );
}

function TextProperties({ clipId }: { clipId: string }) {
  const project = useEditorStore((s) => s.project);
  const updateClip = useEditorStore((s) => s.updateClip);
  const clip = project?.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
  if (!clip?.text) return null;
  const text = clip.text;

  return (
    <Section title="Text">
      <textarea
        value={text.content}
        onChange={(e) => updateClip(clipId, { text: { ...text, content: e.target.value } })}
        rows={2}
        className="w-full bg-canvas border border-line rounded px-2 py-1.5 text-xs outline-none focus:border-accent resize-none mb-2"
      />
      <label className="block mb-2">
        <span className="block text-[11px] text-text-dim mb-1">Font</span>
        <select
          value={text.fontFamily}
          onChange={(e) => updateClip(clipId, { text: { ...text, fontFamily: e.target.value } })}
          className="w-full bg-canvas border border-line rounded-md px-2 py-1.5 text-xs outline-none focus:border-accent"
          style={{ fontFamily: text.fontFamily }}
        >
          {FONT_OPTIONS.map((font) => (
            <option key={font} value={font} style={{ fontFamily: font }}>
              {font}
            </option>
          ))}
        </select>
      </label>
      <div className="flex gap-1.5 mb-2">
        {(["left", "center", "right"] as const).map((a) => (
          <button
            key={a}
            onClick={() => updateClip(clipId, { text: { ...text, align: a } })}
            className={`flex-1 text-[10px] py-1.5 rounded-md capitalize ${text.align === a ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
          >
            {a}
          </button>
        ))}
      </div>
      <div className="flex gap-1.5 mb-2">
        {(["bold", "italic", "underline"] as const).map((s) => (
          <button
            key={s}
            onClick={() => updateClip(clipId, { text: { ...text, [s]: !text[s] } })}
            className={`flex-1 text-[10px] py-1.5 rounded-md capitalize ${text[s] ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
          >
            {s[0].toUpperCase()}
          </button>
        ))}
      </div>
      <Slider label="Font size" value={text.fontSize} min={12} max={140} onChange={(v) => updateClip(clipId, { text: { ...text, fontSize: v } })} unit="px" />
      <Slider label="Letter sp." value={text.letterSpacing} min={-5} max={30} onChange={(v) => updateClip(clipId, { text: { ...text, letterSpacing: v } })} />
      <Slider label="Line height" value={text.lineHeight * 100} min={80} max={250} onChange={(v) => updateClip(clipId, { text: { ...text, lineHeight: v / 100 } })} unit="%" />
      <div className="grid grid-cols-2 gap-2 mb-2">
        <label className="rounded-md border border-line bg-panel-raised p-2">
          <span className="block text-[10px] text-text-dim mb-1">Text color</span>
          <div className="flex items-center gap-2">
            <input type="color" value={text.color} onChange={(e) => updateClip(clipId, { text: { ...text, color: e.target.value } })} className="w-8 h-7 rounded bg-transparent cursor-pointer" />
            <span className="font-mono text-[10px] text-text-dim uppercase">{text.color}</span>
          </div>
        </label>
        <div className="rounded-md border border-line bg-panel-raised p-2">
          <span className="block text-[10px] text-text-dim mb-1">Background</span>
          <div className="flex items-center gap-1.5">
            <input
              type="color"
              value={text.backgroundColor ?? "#000000"}
              onChange={(e) => updateClip(clipId, { text: { ...text, backgroundColor: e.target.value } })}
              className="w-8 h-7 rounded bg-transparent cursor-pointer"
            />
            <button onClick={() => updateClip(clipId, { text: { ...text, backgroundColor: null } })} className="text-[10px] text-text-dim hover:text-text underline decoration-dotted">
              None
            </button>
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 mb-2">
        <button
          onClick={() => updateClip(clipId, { text: { ...text, shadow: !text.shadow } })}
          className={`flex-1 text-[10px] py-1.5 rounded-md ${text.shadow ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
        >
          Shadow
        </button>
        <button
          onClick={() => updateClip(clipId, { text: { ...text, outlineColor: text.outlineColor ? null : "#000000", outlineWidth: text.outlineColor ? 0 : 3 } })}
          className={`flex-1 text-[10px] py-1.5 rounded-md ${text.outlineColor ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
        >
          Outline
        </button>
      </div>
      <p className="text-[11px] text-text-dim mb-1 mt-2">Animate in</p>
      <div className="grid grid-cols-3 gap-1.5">
        {TEXT_ANIMATIONS.map((a) => (
          <button
            key={a}
            onClick={() => updateClip(clipId, { text: { ...text, animationIn: a } })}
            className={`text-[10px] py-1.5 rounded-md capitalize ${text.animationIn === a ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
          >
            {a}
          </button>
        ))}
      </div>
      <p className="text-[11px] text-text-dim mb-1 mt-3">Animate out</p>
      <div className="grid grid-cols-3 gap-1.5">
        {TEXT_ANIMATIONS.filter((a) => a !== "typewriter").map((a) => (
          <button
            key={a}
            onClick={() => updateClip(clipId, { text: { ...text, animationOut: a } })}
            className={`text-[10px] py-1.5 rounded-md capitalize ${text.animationOut === a ? "bg-accent text-white" : "bg-panel-raised hover:bg-line"}`}
          >
            {a === "slideUp" ? "Slide up" : a === "slideDown" ? "Slide down" : a}
          </button>
        ))}
      </div>
    </Section>
  );
}
