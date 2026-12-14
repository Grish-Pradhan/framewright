import { useState } from "react";
import {
  Redo2,
  Undo2,
  Download,
  FolderOpen,
  LayoutDashboard,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { useEditorStore, useTemporalStore } from "../../store/projectStore";
import { useAppView } from "../../lib/security/appView";
import logo from "../../../logo.png";

export default function TopBar({ onOpenProjects }: { onOpenProjects: () => void }) {
  const project = useEditorStore((s) => s.project);
  const renameProject = useEditorStore((s) => s.renameProject);
  const newProject = useEditorStore((s) => s.newProject);
  const setExportOpen = useEditorStore((s) => s.setExportOpen);
  const setView = useAppView((s) => s.setView);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(project?.name ?? "");

  const { undo, redo, pastStates, futureStates } = useTemporalStore((s) => s);

  return (
    <header className="h-14 shrink-0 flex items-center justify-between px-4 border-b border-line bg-panel">
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={() => setView("home")}
          className="flex items-center gap-2 shrink-0"
          title="Dashboard"
        >
          <div className="relative w-8 h-8 rounded-lg bg-black overflow-hidden flex items-center justify-center" aria-label="Framewright logo">
            <img
              src={logo}
              alt="Framewright"
              className="absolute max-w-none w-[91px] h-[91px] left-[-28px] top-[-23px]"
            />
          </div>
          <span className="font-display font-semibold text-[15px] tracking-tight text-text hidden sm:inline">
            Framewright
          </span>
        </button>
        <div className="w-px h-5 bg-line mx-1 hidden sm:block" />
        {editingName ? (
          <input
            autoFocus
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={() => {
              renameProject(draftName || "Untitled project");
              setEditingName(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            className="bg-panel-raised border border-line rounded px-2 py-1 text-sm text-text w-48 outline-none focus:border-accent"
          />
        ) : (
          <button
            onClick={() => {
              setDraftName(project?.name ?? "");
              setEditingName(true);
            }}
            className="text-sm text-text-dim hover:text-text truncate max-w-[220px] text-left"
            title="Rename project"
          >
            {project?.name ?? "No project"}
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <button
          onClick={() => undo()}
          disabled={pastStates.length === 0}
          className="p-2 rounded-md text-text-dim hover:text-text hover:bg-panel-raised disabled:opacity-30 disabled:hover:bg-transparent"
          title="Undo (Ctrl+Z)"
        >
          <Undo2 size={17} />
        </button>
        <button
          onClick={() => redo()}
          disabled={futureStates.length === 0}
          className="p-2 rounded-md text-text-dim hover:text-text hover:bg-panel-raised disabled:opacity-30 disabled:hover:bg-transparent"
          title="Redo (Ctrl+Shift+Z)"
        >
          <Redo2 size={17} />
        </button>
        <div className="w-px h-5 bg-line mx-1" />
        <button
          onClick={onOpenProjects}
          className="p-2 rounded-md text-text-dim hover:text-text hover:bg-panel-raised"
          title="Open project"
        >
          <FolderOpen size={17} />
        </button>
        <button
          onClick={() => newProject()}
          className="p-2 rounded-md text-text-dim hover:text-text hover:bg-panel-raised"
          title="New project"
        >
          <Plus size={17} />
        </button>
        <div className="w-px h-5 bg-line mx-1" />
        <button
          onClick={() => setView("home")}
          className="flex items-center gap-1.5 text-xs text-text-dim hover:text-text bg-panel-raised hover:bg-line/60 border border-line px-2.5 py-1.5 rounded-md transition-colors"
          title="Dashboard"
        >
          <LayoutDashboard size={15} />
          <span className="hidden md:inline">Dashboard</span>
        </button>
        <button
          onClick={() => setView("studio")}
          className="flex items-center gap-1.5 text-xs text-text-dim hover:text-text bg-panel-raised hover:bg-line/60 border border-line px-2.5 py-1.5 rounded-md transition-colors"
          title="Open Secure Studio — signing, encryption, certificates"
        >
          <ShieldCheck size={15} className="text-accent" />
          <span className="hidden md:inline">Secure Studio</span>
        </button>
        <button
          onClick={() => setExportOpen(true)}
          className="flex items-center gap-1.5 bg-accent hover:bg-accent/90 text-white text-sm font-medium px-3.5 py-1.5 rounded-md transition-colors"
        >
          <Download size={15} />
          Export
        </button>
      </div>
    </header>
  );
}
