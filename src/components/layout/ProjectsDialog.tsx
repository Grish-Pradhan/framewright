import { useEffect, useState } from "react";
import { X, FileVideo, Copy, Trash2, Plus } from "lucide-react";
import { listProjects, saveProject, deleteProject } from "../../lib/db";
import { useEditorStore } from "../../store/projectStore";
import type { Project } from "../../types";
import { newId } from "../../lib/id";

export default function ProjectsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const openProject = useEditorStore((s) => s.openProject);
  const newProject = useEditorStore((s) => s.newProject);
  const currentProjectId = useEditorStore((s) => s.project?.id);

  useEffect(() => {
    if (open) void listProjects().then((p) => setProjects(p.sort((a, b) => b.updatedAt - a.updatedAt)));
  }, [open]);

  if (!open) return null;

  async function handleDuplicate(p: Project) {
    const copy: Project = { ...p, id: newId(), name: `${p.name} copy`, createdAt: Date.now(), updatedAt: Date.now() };
    await saveProject(copy);
    setProjects((prev) => [copy, ...prev]);
  }

  async function handleDelete(id: string) {
    await deleteProject(id);
    setProjects((prev) => prev.filter((p) => p.id !== id));
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center fw-fade-in">
      <div className="w-[520px] max-h-[70vh] flex flex-col fw-panel bg-panel rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-line">
          <h2 className="text-sm font-semibold font-display">Your projects</h2>
          <button onClick={onClose} className="p-1 rounded hover:bg-panel-raised text-text-dim hover:text-text">
            <X size={16} />
          </button>
        </div>
        <div className="p-3">
          <button
            onClick={() => {
              newProject();
              onClose();
            }}
            className="w-full flex items-center justify-center gap-2 bg-accent hover:bg-accent/90 text-white text-sm font-medium py-2 rounded-md"
          >
            <Plus size={14} /> New project
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-1.5">
          {projects.length === 0 && <p className="text-xs text-text-dim text-center mt-6">No saved projects yet.</p>}
          {projects.map((p) => (
            <div key={p.id} className={`flex items-center gap-2.5 px-3 py-2 rounded-md ${p.id === currentProjectId ? "bg-accent/15" : "bg-panel-raised"}`}>
              <FileVideo size={16} className="text-accent shrink-0" />
              <button
                onClick={() => {
                  openProject(p);
                  onClose();
                }}
                className="flex-1 text-left min-w-0"
              >
                <p className="text-xs truncate">{p.name}</p>
                <p className="text-[10px] text-text-dim">{new Date(p.updatedAt).toLocaleString()}</p>
              </button>
              <button onClick={() => handleDuplicate(p)} className="p-1.5 text-text-dim hover:text-text" title="Duplicate">
                <Copy size={13} />
              </button>
              <button onClick={() => handleDelete(p.id)} className="p-1.5 text-text-dim hover:text-red-400" title="Delete">
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
