import { useRef } from "react";
import { useEditorStore } from "../../store/projectStore";
import { rafThrottle } from "../../lib/rafThrottle";

function formatTick(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function TimelineRuler({ zoom, width }: { zoom: number; width: number }) {
  const setPlayhead = useEditorStore((s) => s.setPlayhead);
  const setPlaying = useEditorStore((s) => s.setPlaying);
  const scrubbing = useRef(false);
  const lastX = useRef(0);

  const throttledScrub = useRef(
    rafThrottle((rect: DOMRect) => {
      setPlayhead(Math.max(0, (lastX.current - rect.left) / zoom));
    })
  );

  const step = zoom < 30 ? 10 : zoom < 60 ? 5 : zoom < 120 ? 2 : 1;
  const totalSeconds = Math.max(30, width / zoom);
  const ticks: number[] = [];
  for (let t = 0; t <= totalSeconds; t += step) ticks.push(t);

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    setPlaying(false);
    scrubbing.current = true;
    lastX.current = e.clientX;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    setPlayhead(Math.max(0, (e.clientX - rect.left) / zoom));
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!scrubbing.current) return;
    lastX.current = e.clientX;
    throttledScrub.current(e.currentTarget.getBoundingClientRect());
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    scrubbing.current = false;
    throttledScrub.current.cancel();
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);
  }

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className="relative h-6 border-b border-line cursor-pointer touch-none"
      style={{ width: totalSeconds * zoom }}
    >
      {ticks.map((t) => (
        <div key={t} className="absolute top-0 bottom-0 flex flex-col justify-end" style={{ left: t * zoom }}>
          <div className="w-px h-2 bg-line" />
          <span className="text-[9px] text-text-dim absolute bottom-2 left-1 whitespace-nowrap">{formatTick(t)}</span>
        </div>
      ))}
    </div>
  );
}
