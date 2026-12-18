/**
 * Battery health estimate for the Crafty, worked out from recorded sessions.
 *
 * The Crafty only reports its charge in whole percent and does not report the
 * battery's health. What can be measured is how long the heater ran for how
 * much charge: minutes of heating per 1 % gives the runtime of a full charge.
 * One session is a rough number (the percent is coarse and sags under load), so
 * the estimate is the median of the last few sessions.
 */

import type { Session } from "../../utils/sessionHistory";

export type BaselineMode = "spec" | "measured";

export interface BatteryConfig {
  /** Record battery use with every session */
  enabled: boolean;
  /** Also keep the undocumented battery/system status registers */
  logRegisters: boolean;
  /** Compare against the published runtime, or against your first sessions */
  baseline: BaselineMode;
  /** Runtime of a new battery in minutes, for the "spec" baseline */
  specMinutes: number;
  /** Warn when the estimated health falls below this percent */
  alertBelow: number;
  /** How many recent sessions the estimate averages */
  window: number;
  /** Sessions that used less than this many percent are too coarse to use */
  minDrop: number;
}

export const BatteryLimits = {
  specMinutes: { min: 20, max: 80, step: 1 },
  alertBelow: { min: 50, max: 95, step: 5 },
  window: { min: 3, max: 20, step: 1 },
  minDrop: { min: 5, max: 30, step: 1 },
} as const;

export const DEFAULT_BATTERY_CONFIG: BatteryConfig = {
  enabled: true,
  logRegisters: true,
  baseline: "spec",
  specMinutes: 40,
  alertBelow: 75,
  window: 7,
  minDrop: 10,
};

/** How many of the first usable sessions make up the "measured" baseline */
export const MEASURED_BASELINE_SESSIONS = 5;

const finiteOr = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

export const normalizeBatteryConfig = (
  input: Partial<BatteryConfig> | null | undefined
): BatteryConfig => {
  const raw = { ...DEFAULT_BATTERY_CONFIG, ...(input ?? {}) };
  const within = (key: keyof typeof BatteryLimits) =>
    Math.round(
      clamp(
        finiteOr(raw[key], DEFAULT_BATTERY_CONFIG[key]),
        BatteryLimits[key].min,
        BatteryLimits[key].max
      )
    );
  return {
    enabled: raw.enabled !== false,
    logRegisters: raw.logRegisters !== false,
    baseline: raw.baseline === "measured" ? "measured" : "spec",
    specMinutes: within("specMinutes"),
    alertBelow: within("alertBelow"),
    window: within("window"),
    minDrop: within("minDrop"),
  };
};

export interface BatteryPoint {
  startedAt: number;
  /** Device usage time when the session began, hours; null if unknown */
  odometerHours: number | null;
  /** Percent of charge the session used */
  drop: number;
  /** Minutes the heater ran */
  minutes: number;
  /** Estimated runtime of a full charge, minutes */
  fullChargeMinutes: number;
  target: number;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
};

/** One point per session that used enough charge to say something, oldest first */
export const batteryPoints = (
  sessions: Session[],
  config: BatteryConfig
): BatteryPoint[] =>
  sessions
    .flatMap((session): BatteryPoint[] => {
      const { batteryStart, batteryEnd } = session;
      if (typeof batteryStart !== "number" || typeof batteryEnd !== "number") {
        return [];
      }
      const drop = batteryStart - batteryEnd;
      // Charging during a session (or a bad reading) gives a negative drop
      if (drop < config.minDrop) return [];
      const minutes = session.durationSeconds / 60;
      return [
        {
          startedAt: session.startedAt,
          odometerHours:
            typeof session.odometerMinutes === "number"
              ? session.odometerMinutes / 60
              : null,
          drop,
          minutes,
          fullChargeMinutes: (minutes * 100) / drop,
          target: session.maxTarget,
        },
      ];
    })
    .sort((a, b) => a.startedAt - b.startedAt);

export interface BatteryHealth {
  /** Sessions that were long enough to use */
  usableSessions: number;
  /** Estimated runtime of a full charge, minutes; null with no usable session */
  fullChargeMinutes: number | null;
  /** What it is compared with, minutes; null while a measured baseline builds up */
  baselineMinutes: number | null;
  /** Estimate relative to the baseline, percent; can be above 100 */
  healthPercent: number | null;
  /** True when the health fell below the alert level */
  alert: boolean;
  /** How many more sessions the measured baseline needs */
  sessionsUntilBaseline: number;
  points: BatteryPoint[];
}

export const assessBattery = (
  sessions: Session[],
  config: BatteryConfig
): BatteryHealth => {
  const points = batteryPoints(sessions, config);
  const recent = points.slice(-config.window);
  const fullChargeMinutes =
    recent.length === 0
      ? null
      : median(recent.map((point) => point.fullChargeMinutes));

  let baselineMinutes: number | null = null;
  let sessionsUntilBaseline = 0;
  if (config.baseline === "spec") {
    baselineMinutes = config.specMinutes;
  } else if (points.length >= MEASURED_BASELINE_SESSIONS) {
    baselineMinutes = median(
      points
        .slice(0, MEASURED_BASELINE_SESSIONS)
        .map((point) => point.fullChargeMinutes)
    );
  } else {
    sessionsUntilBaseline = MEASURED_BASELINE_SESSIONS - points.length;
  }

  const healthPercent =
    fullChargeMinutes === null || baselineMinutes === null
      ? null
      : Math.round((fullChargeMinutes / baselineMinutes) * 100);

  return {
    usableSessions: points.length,
    fullChargeMinutes:
      fullChargeMinutes === null
        ? null
        : Math.round(fullChargeMinutes * 10) / 10,
    baselineMinutes:
      baselineMinutes === null ? null : Math.round(baselineMinutes * 10) / 10,
    healthPercent,
    // One session is too noisy to alarm anyone
    alert:
      healthPercent !== null &&
      recent.length >= Math.min(config.window, 3) &&
      healthPercent < config.alertBelow,
    sessionsUntilBaseline,
    points,
  };
};

const csvField = (value: string | number | null) => {
  const text = value === null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Every session that has battery data, with the raw registers, oldest first */
export const batteryLogToCsv = (sessions: Session[]) =>
  [
    [
      "start",
      "odometer_min",
      "duration_min",
      "battery_start",
      "battery_end",
      "target_c",
      "battery_status_1",
      "battery_status_2",
      "system_status",
    ],
    ...[...sessions]
      .filter(
        (s) =>
          typeof s.batteryStart === "number" && typeof s.batteryEnd === "number"
      )
      .sort((a, b) => a.startedAt - b.startedAt)
      .map((s) => [
        new Date(s.startedAt).toISOString(),
        s.odometerMinutes ?? null,
        Math.round((s.durationSeconds / 60) * 10) / 10,
        s.batteryStart ?? null,
        s.batteryEnd ?? null,
        s.maxTarget,
        s.registers?.[0] ?? null,
        s.registers?.[1] ?? null,
        s.registers?.[2] ?? null,
      ]),
  ]
    .map((row) => row.map(csvField).join(","))
    .join("\n");
