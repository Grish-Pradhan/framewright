/**
 * Canonical JSON serialization.
 *
 * Both the browser and the backend must produce *byte identical* strings when
 * signing or authenticating structured payloads (signed video metadata, secure
 * channel transcripts, package manifests).  `JSON.stringify` on a plain object
 * depends on key insertion order, which is a classic source of cross-component
 * signature mismatches, so we define one deterministic serializer here and use
 * it everywhere.
 *
 * Rules:
 *  - Object keys are sorted lexicographically by UTF-16 code unit order.
 *  - `undefined` object properties are omitted; `undefined` array elements are
 *    serialized as `null` (matching JSON.stringify).
 *  - Arrays preserve their order.
 *  - Numbers are serialized with `JSON.stringify` semantics (no NaN/Infinity
 *    — these are rejected because they cannot be represented).
 *  - Strings and other primitives use standard JSON escaping.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export class CanonicalizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CanonicalizationError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Serializes `value` into canonical JSON text.
 *
 * @throws {CanonicalizationError} when the value contains types that cannot be
 *         represented (functions, symbols, NaN, Infinity, cyclic references).
 */
export function canonicalize(value: unknown, seen = new Set<object>()): string {
  if (value === null) return "null";

  const type = typeof value;
  if (type === "string") return JSON.stringify(value);
  if (type === "boolean") return value ? "true" : "false";
  if (type === "number") {
    if (!Number.isFinite(value as number)) {
      throw new CanonicalizationError(`Cannot canonicalize non-finite number: ${String(value)}`);
    }
    return JSON.stringify(value);
  }
  if (type === "undefined") {
    throw new CanonicalizationError("Cannot canonicalize an undefined value.");
  }
  if (type !== "object") {
    throw new CanonicalizationError(`Cannot canonicalize value of type ${type}.`);
  }

  const obj = value as object;
  if (seen.has(obj)) throw new CanonicalizationError("Cannot canonicalize a cyclic structure.");
  seen.add(obj);
  try {
    if (Array.isArray(value)) {
      const items = value.map((item) => (item === undefined ? "null" : canonicalize(item, seen)));
      return `[${items.join(",")}]`;
    }
    if (!isPlainObject(value)) {
      const name = (obj as { constructor?: { name?: string } }).constructor?.name ?? "object";
      throw new CanonicalizationError(`Cannot canonicalize instance of ${name}.`);
    }
    const keys = Object.keys(value).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${canonicalize(entry, seen)}`);
    }
    return `{${parts.join(",")}}`;
  } finally {
    seen.delete(obj);
  }
}

/** Convenience wrapper: canonical bytes of `value` as UTF-8. */
export function canonicalizeBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalize(value));
}
