import {
  type BatteryConfig,
  DEFAULT_BATTERY_CONFIG,
  normalizeBatteryConfig,
} from "../devices/crafty/batteryHealth";
import {
  DEFAULT_RAMP_CONFIG,
  normalizeRampConfig,
  type RampConfig,
} from "../devices/crafty/ramp";
import {
  MAX_STORED_SESSIONS,
  type Session,
  sanitizeSession,
} from "./sessionHistory";

const BACKUP_KIND = "reactive-volcano-backup";
const BACKUP_VERSION = 1;

export interface Backup {
  kind: typeof BACKUP_KIND;
  version: number;
  exportedAt: string;
  sessions: Session[];
  rampConfig: RampConfig;
  batteryConfig: BatteryConfig;
}

export const createBackup = (
  sessions: Session[],
  rampConfig: RampConfig,
  batteryConfig: BatteryConfig,
  now = new Date()
): Backup => ({
  kind: BACKUP_KIND,
  version: BACKUP_VERSION,
  exportedAt: now.toISOString(),
  sessions,
  rampConfig,
  batteryConfig,
});

const isSession = (value: unknown): value is Session => {
  if (typeof value !== "object" || value === null) return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.id === "string" &&
    typeof s.device === "string" &&
    typeof s.startedAt === "number" &&
    typeof s.durationSeconds === "number" &&
    Array.isArray(s.samples)
  );
};

/** Reads backup text; null when it is not a backup this app understands */
export const parseBackup = (text: string): Backup | null => {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const raw = data as Record<string, unknown>;
  if (raw.kind !== BACKUP_KIND || !Array.isArray(raw.sessions)) return null;
  // Settings of a newer or older version are cleaned up by the normalizers
  return {
    kind: BACKUP_KIND,
    version: typeof raw.version === "number" ? raw.version : BACKUP_VERSION,
    exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : "",
    sessions: raw.sessions.filter(isSession).map(sanitizeSession),
    rampConfig: normalizeRampConfig(
      (raw.rampConfig as Partial<RampConfig>) ?? DEFAULT_RAMP_CONFIG
    ),
    batteryConfig: normalizeBatteryConfig(
      (raw.batteryConfig as Partial<BatteryConfig>) ?? DEFAULT_BATTERY_CONFIG
    ),
  };
};

/** Adds the sessions we do not have yet, newest first; keeps ours on a clash */
export const mergeSessions = (current: Session[], incoming: Session[]) => {
  const known = new Set(current.map((session) => session.id));
  const added = incoming.filter((session) => !known.has(session.id));
  const merged = [...current, ...added]
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, MAX_STORED_SESSIONS);
  const kept = new Set(merged.map((session) => session.id));
  return {
    sessions: merged,
    added: added.filter((session) => kept.has(session.id)).length,
  };
};
