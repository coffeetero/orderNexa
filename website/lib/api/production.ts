/** Shared request parsing for the Post Orders to Production routes. */
export const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** A list from a JSON body: undefined/null → null (all); a string array → it (capped); anything else → undefined (bad). */
export function bodyList(v: unknown, max = 200): string[] | null | undefined {
  if (v === undefined || v === null) return null;
  return Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]).slice(0, max) : undefined;
}
