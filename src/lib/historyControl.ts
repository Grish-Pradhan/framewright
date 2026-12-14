import { temporalStore } from "../store/projectStore";

/** Call at the start of a drag (pointerdown) to stop every intermediate mouse-move
 *  from being pushed onto the undo/redo history stack. Without this, dragging a clip
 *  or slider floods history with hundreds of snapshots per second and can freeze the tab. */
export function pauseHistory(): void {
  temporalStore.getState().pause();
}

/** Call at the end of a drag (pointerup). Resumes tracking so the *next* state change
 *  is recorded as a single undo step. */
export function resumeHistory(): void {
  temporalStore.getState().resume();
}
