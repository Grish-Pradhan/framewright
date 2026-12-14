import { AlertTriangle, X } from "lucide-react";
import { useEditorStore } from "../../store/projectStore";

export default function ErrorToasts() {
  const errors = useEditorStore((s) => s.errors);
  const dismissError = useEditorStore((s) => s.dismissError);

  if (errors.length === 0) return null;

  return (
    <div className="fixed bottom-20 right-4 z-[60] space-y-2 w-80">
      {errors.map((err) => (
        <div key={err.id} className="fw-fade-in flex items-start gap-2 bg-panel border border-red-500/40 rounded-lg shadow-xl p-3">
          <AlertTriangle size={15} className="text-red-400 shrink-0 mt-0.5" />
          <p className="text-xs text-text flex-1">{err.message}</p>
          <button onClick={() => dismissError(err.id)} className="text-text-dim hover:text-text shrink-0">
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
