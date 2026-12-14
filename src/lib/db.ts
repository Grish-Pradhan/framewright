import { openDB, type IDBPDatabase } from "idb";
import type { Project } from "../types";

const DB_NAME = "framewright-db";
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("projects")) {
          db.createObjectStore("projects", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("blobs")) {
          db.createObjectStore("blobs");
        }
      },
    });
  }
  return dbPromise;
}

export async function saveProject(project: Project): Promise<void> {
  const db = await getDb();
  await db.put("projects", project);
}

export async function loadProject(id: string): Promise<Project | undefined> {
  const db = await getDb();
  return db.get("projects", id);
}

export async function listProjects(): Promise<Project[]> {
  const db = await getDb();
  return db.getAll("projects");
}

export async function deleteProject(id: string): Promise<void> {
  const db = await getDb();
  await db.delete("projects", id);
}

export async function putBlob(key: string, blob: Blob): Promise<void> {
  const db = await getDb();
  await db.put("blobs", blob, key);
}

export async function getBlob(key: string): Promise<Blob | undefined> {
  const db = await getDb();
  return db.get("blobs", key);
}

export async function deleteBlob(key: string): Promise<void> {
  const db = await getDb();
  await db.delete("blobs", key);
}

/** Estimate current storage usage, when the browser exposes the API. */
export async function estimateStorage(): Promise<{ usage: number; quota: number } | null> {
  if (navigator.storage?.estimate) {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { usage, quota };
  }
  return null;
}
