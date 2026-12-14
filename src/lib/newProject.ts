import type { Project, Track } from "../types";
import { newId } from "./id";

export function createDefaultTracks(): Track[] {
  return [
    { id: newId(), type: "video", name: "Video 1", clips: [], locked: false, hidden: false, muted: false, height: 64 },
    { id: newId(), type: "text", name: "Text", clips: [], locked: false, hidden: false, muted: false, height: 40 },
    { id: newId(), type: "caption", name: "Captions", clips: [], locked: false, hidden: false, muted: false, height: 40 },
    { id: newId(), type: "audio", name: "Audio 1", clips: [], locked: false, hidden: false, muted: false, height: 52 },
  ];
}

export function createNewProject(name = "Untitled project"): Project {
  const now = Date.now();
  return {
    id: newId(),
    name,
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 0,
    media: [],
    tracks: createDefaultTracks(),
    captions: [],
    settings: { aspectRatio: "16:9", backgroundColor: "#000000" },
    createdAt: now,
    updatedAt: now,
  };
}
