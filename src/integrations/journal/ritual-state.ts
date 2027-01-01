// When each ritual last ran (or was skipped), kept on disk so a run that came due while uxie was
// off can be offered when it is back. A missing or unreadable file reads as "never ran".
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { log } from "../../lib/log.ts";

export type RitualKind = "morning" | "evening" | "weekly";

export interface RitualState {
  get(kind: RitualKind): string | undefined; // ISO time
  set(kind: RitualKind, at: string): void;
}

export function memoryRitualState(initial: Partial<Record<RitualKind, string>> = {}): RitualState {
  const data = { ...initial };
  return {
    get: (kind) => data[kind],
    set: (kind, at) => {
      data[kind] = at;
    },
  };
}

export function fileRitualState(path: string): RitualState {
  let initial: Partial<Record<RitualKind, string>> = {};
  try {
    initial = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") log.warn("ritual state unreadable", { path, err });
  }
  const data = { ...initial };
  return {
    get: (kind) => data[kind],
    set: (kind, at) => {
      data[kind] = at;
      try {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify(data, null, 2));
      } catch (err) {
        log.warn("ritual state not saved", { path, err });
      }
    },
  };
}
