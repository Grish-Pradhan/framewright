import { useEffect, useRef, useState } from "react";
import { useEditorStore } from "./store/projectStore";
import { listProjects } from "./lib/db";
import TopBar from "./components/layout/TopBar";
import LeftSidebar from "./components/layout/LeftSidebar";
import PreviewPlayer from "./components/preview/PreviewPlayer";
import PropertiesPanel from "./components/properties/PropertiesPanel";
import Timeline from "./components/timeline/Timeline";
import ExportDialog from "./components/export/ExportDialog";
import ProjectsDialog from "./components/layout/ProjectsDialog";
import ErrorToasts from "./components/layout/ErrorToasts";
import SecurityStudio from "./components/studio/SecurityStudio";
import Dashboard from "./components/dashboard/Dashboard";
import { useAppView } from "./lib/security/appView";
import { useAuth } from "./lib/security/authStore";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";

export default function App() {
  const project = useEditorStore((s) => s.project);
  const newProject = useEditorStore((s) => s.newProject);
  const openProject = useEditorStore((s) => s.openProject);
  const persist = useEditorStore((s) => s.persist);
  const view = useAppView((s) => s.view);
  const setView = useAppView((s) => s.setView);
  const authStatus = useAuth((s) => s.status);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [timelineHeight, setTimelineHeight] = useState(260);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resizingRef = useRef<{ startY: number; startHeight: number } | null>(null);

  useKeyboardShortcuts();

  // Editor requires sign-in.
  useEffect(() => {
    if (view === "editor" && authStatus === "anon") setView("studio");
  }, [view, authStatus, setView]);

  function handleResizeStart(e: React.PointerEvent) {
    resizingRef.current = { startY: e.clientY, startHeight: timelineHeight };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }
  function handleResizeMove(e: React.PointerEvent) {
    const r = resizingRef.current;
    if (!r) return;
    const next = r.startHeight - (e.clientY - r.startY);
    setTimelineHeight(Math.min(520, Math.max(140, next)));
  }
  function handleResizeEnd(e: React.PointerEvent) {
    resizingRef.current = null;
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);
  }

  // Load the most recently edited project on first launch, or start a new one.
  useEffect(() => {
    let cancelled = false;
    listProjects().then((projects) => {
      if (cancelled) return;
      if (projects.length > 0) {
        const latest = projects.sort((a, b) => b.updatedAt - a.updatedAt)[0];
        openProject(latest);
      } else {
        newProject();
      }
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced autosave whenever the project changes.
  useEffect(() => {
    if (!project) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void persist();
    }, 1200);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [project, persist]);

  if (view === "studio") {
    return (
      <div className="h-screen w-screen bg-canvas text-text overflow-hidden">
        <SecurityStudio />
        <ErrorToasts />
      </div>
    );
  }

  // The global dashboard is the app's landing page — it reads IndexedDB
  // itself, so it renders even while the editor project is still loading.
  if (view === "home") {
    return (
      <div className="h-screen w-screen bg-canvas text-text overflow-hidden">
        <Dashboard />
        <ErrorToasts />
      </div>
    );
  }

  // Gate editor behind sign-in.
  if (authStatus !== "authed") {
    return (
      <div className="h-screen w-screen bg-canvas text-text overflow-hidden">
        <SecurityStudio />
        <ErrorToasts />
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-canvas text-text-dim text-sm">
        Loading Framewright…
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-canvas text-text overflow-hidden">
      <TopBar onOpenProjects={() => setProjectsOpen(true)} />
      <div className="flex-1 flex min-h-0">
        <LeftSidebar />
        <PreviewPlayer />
        <PropertiesPanel />
      </div>
      <div
        onPointerDown={handleResizeStart}
        onPointerMove={handleResizeMove}
        onPointerUp={handleResizeEnd}
        className="h-1.5 shrink-0 bg-panel border-t border-line cursor-row-resize hover:bg-accent/40 transition-colors touch-none"
        title="Drag to resize the timeline"
      />
      <div style={{ height: timelineHeight }} className="shrink-0">
        <Timeline />
      </div>
      <ExportDialog />
      <ProjectsDialog open={projectsOpen} onClose={() => setProjectsOpen(false)} />
      <ErrorToasts />
    </div>
  );
}
