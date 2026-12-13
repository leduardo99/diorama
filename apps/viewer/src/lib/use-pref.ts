import { useCallback, useState } from 'react';
import { z } from 'zod';
import { parseJson } from '@diorama/schema';

/** The schemas of the plain preferences: a switch, a zoom or size that is a positive number, and free text. */
export const boolPref = z.boolean();
export const scalePref = z.number().positive();
export const textPref = z.string();

/**
 * What a stored preference reads as: the stored text through its schema, or `initial` when there is none, it is not JSON,
 * it is empty or it fails the schema (stale after an update, or edited by hand). Silent by design: storage is best-effort
 * and a bad value is no reason to bother the user. Never throws.
 */
export function readPref<T>(raw: string | null, initial: T, schema: z.ZodType<T>): T {
  if (raw === null) return initial;
  const parsed = parseJson(raw, schema, 'preference');
  return parsed.ok ? parsed.value : initial;
}

/** A per-browser preference, checked against `schema` on every read. Storage can be blocked, so every access is guarded. */
export function usePref<T>(key: string, initial: T, schema: z.ZodType<T>) {
  const storageKey = `diorama:${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      return readPref(localStorage.getItem(storageKey), initial, schema);
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (next: T) => {
      setValue(next);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Not persisted; the preference still applies for this session.
      }
    },
    [storageKey],
  );
  return [value, set] as const;
}
