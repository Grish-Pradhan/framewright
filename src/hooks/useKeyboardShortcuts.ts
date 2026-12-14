import { useEffect } from "react";
import { useEditorStore, temporalStore } from "../store/projectStore";
import { audioEngine } from "../lib/audioEngine";

export function useKeyboardShortcuts() {
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      const isTyping = target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
      const store = useEditorStore.getState();

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) temporalStore.getState().redo();
        else temporalStore.getState().undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        temporalStore.getState().redo();
        return;
      }

      if (isTyping) return;

      if (e.key === " ") {
        e.preventDefault();
        audioEngine.getContext();
        store.setPlaying(!store.isPlaying);
      } else if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.metaKey) {
        const id = store.selectedClipIds[0];
        if (id) store.splitClipAt(id, store.playhead);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        const id = store.selectedClipIds[0];
        if (id) {
          e.preventDefault();
          store.deleteClip(id);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        const id = store.selectedClipIds[0];
        if (id) {
          e.preventDefault();
          store.duplicateClip(id);
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 1 / (store.project?.fps ?? 30);
        store.setPlayhead(Math.max(0, store.playhead - step));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 1 / (store.project?.fps ?? 30);
        store.setPlayhead(store.playhead + step);
      }
    }

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
