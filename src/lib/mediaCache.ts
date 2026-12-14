import { getBlob } from "./db";

const urlCache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

/** Resolve a blobKey to a stable object URL, caching for the session. */
export async function resolveBlobUrl(blobKey: string): Promise<string> {
  const cached = urlCache.get(blobKey);
  if (cached) return cached;

  const inFlight = pending.get(blobKey);
  if (inFlight) return inFlight;

  const promise = (async () => {
    const blob = await getBlob(blobKey);
    if (!blob) throw new Error("Media file is missing from local storage.");
    const url = URL.createObjectURL(blob);
    urlCache.set(blobKey, url);
    pending.delete(blobKey);
    return url;
  })();

  pending.set(blobKey, promise);
  return promise;
}

export function getCachedBlobUrl(blobKey: string): string | undefined {
  return urlCache.get(blobKey);
}
