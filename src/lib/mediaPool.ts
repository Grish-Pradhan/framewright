import type { MediaAsset } from "../types";
import { resolveBlobUrl } from "./mediaCache";

type PoolEl = HTMLVideoElement | HTMLImageElement | HTMLAudioElement;

class MediaPool {
  private elements = new Map<string, PoolEl>();
  private loading = new Map<string, Promise<PoolEl>>();

  async ensure(asset: MediaAsset): Promise<PoolEl> {
    const existing = this.elements.get(asset.id);
    if (existing) return existing;

    const inFlight = this.loading.get(asset.id);
    if (inFlight) return inFlight;

    const promise = (async () => {
      const url = await resolveBlobUrl(asset.blobKey);
      let el: PoolEl;
      if (asset.type === "video") {
        const video = document.createElement("video");
        video.src = url;
        video.crossOrigin = "anonymous";
        video.muted = false;
        video.playsInline = true;
        video.preload = "auto";
        el = video;
      } else if (asset.type === "audio") {
        const audio = document.createElement("audio");
        audio.src = url;
        audio.preload = "auto";
        el = audio;
      } else {
        const img = new Image();
        img.src = url;
        el = img;
      }
      this.elements.set(asset.id, el);
      this.loading.delete(asset.id);
      return el;
    })();

    this.loading.set(asset.id, promise);
    return promise;
  }

  get(mediaId: string): PoolEl | undefined {
    return this.elements.get(mediaId);
  }

  clear() {
    for (const el of this.elements.values()) {
      if (el instanceof HTMLVideoElement || el instanceof HTMLAudioElement) {
        el.pause();
        el.src = "";
      }
    }
    this.elements.clear();
  }
}

export const mediaPool = new MediaPool();
