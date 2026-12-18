/** One reading of a connected device, temperatures in °C */
export interface SessionReading {
  time: number;
  /** null when the device does not measure it (Venty/Veazy) */
  temp: number | null;
  target: number;
  heating: boolean;
  reached: boolean;
  pumping: boolean;
  /** Sample every couple of seconds instead of every few (Crafty ramp mode) */
  fine?: boolean;
  /** How many draws ramp mode has counted so far in this session */
  draws?: number;
  /** Battery percent, when the battery log is on */
  battery?: number | null;
  /** Total time the device was in use, in minutes (its "odometer") */
  odometerMinutes?: number | null;
  /** Raw battery/system status registers, when logging them is on */
  registers?: [number, number, number] | null;
}

/** A session that is still being recorded */
export interface ActiveSession {
  startedAt: number;
  maxTarget: number;
  peakTemp: number | null;
  reachedAt: number | null;
  pumpCycles: number;
  wasPumping: boolean;
  lastSampleAt: number;
  /** [time in ms, °C] */
  samples: [number, number][];
  fine: boolean;
  drawCount: number;
  /** When ramp mode counted a draw, in ms */
  drawTimes: number[];
  initialTarget: number;
  lastTarget: number;
  /** [time in ms, target in °C]; only when the target changed */
  targetChanges: [number, number][];
  batteryStart: number | null;
  batteryEnd: number | null;
  odometerMinutes: number | null;
  registers: [number, number, number] | null;
}

/** A finished heater session as it is stored */
export interface Session {
  id: string;
  device: string;
  startedAt: number;
  durationSeconds: number;
  maxTarget: number;
  /** null when the device does not report its current temperature */
  peakTemp: number | null;
  /** Seconds from heater on until the target was first reached */
  heatUpSeconds: number | null;
  pumpCycles: number;
  /** [seconds since start, °C] */
  samples: [number, number][];
  /** Seconds since start of each draw ramp mode counted */
  draws?: number[];
  /** [seconds since start, °C] each time the target changed during the session */
  targets?: [number, number][];
  /** Battery percent at the start and end of the session */
  batteryStart?: number | null;
  batteryEnd?: number | null;
  /** The device's total usage time at the start of the session, in minutes */
  odometerMinutes?: number | null;
  /** Raw [battery status 1, battery status 2, system status] at the end */
  registers?: [number, number, number] | null;
}

export const SAMPLE_INTERVAL_MS = 5_000;
export const FINE_SAMPLE_INTERVAL_MS = 2_000;
export const MAX_FINE_SESSION_POINTS = 300;
// Shorter sessions are mostly accidental taps on the heater
export const MIN_SESSION_SECONDS = 30;
export const MAX_STORED_SESSIONS = 300;
export const MAX_SESSION_POINTS = 120;
// Anything above is an "unknown" marker from the device, not a temperature
export const MAX_PLAUSIBLE_TEMP = 300;

export const isPlausibleTemp = (temp: number | null): temp is number =>
  temp !== null &&
  Number.isFinite(temp) &&
  temp >= 0 &&
  temp <= MAX_PLAUSIBLE_TEMP;

const isPercent = (value: number | null | undefined): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 100;

const maxTemp = (a: number | null, b: number | null) => {
  if (!isPlausibleTemp(b)) return a;
  return a === null ? b : Math.max(a, b);
};

const DAY_MS = 24 * 60 * 60 * 1000;

export const startSession = (reading: SessionReading): ActiveSession => ({
  startedAt: reading.time,
  maxTarget: reading.target,
  peakTemp: isPlausibleTemp(reading.temp) ? reading.temp : null,
  reachedAt: reading.reached ? reading.time : null,
  pumpCycles: reading.pumping ? 1 : 0,
  wasPumping: reading.pumping,
  lastSampleAt: reading.time,
  samples: isPlausibleTemp(reading.temp) ? [[reading.time, reading.temp]] : [],
  fine: reading.fine ?? false,
  drawCount: reading.draws ?? 0,
  drawTimes: [],
  initialTarget: reading.target,
  lastTarget: reading.target,
  targetChanges: [],
  batteryStart: isPercent(reading.battery) ? reading.battery : null,
  batteryEnd: isPercent(reading.battery) ? reading.battery : null,
  odometerMinutes:
    typeof reading.odometerMinutes === "number"
      ? reading.odometerMinutes
      : null,
  registers: reading.registers ?? null,
});

export const updateSession = (
  session: ActiveSession,
  reading: SessionReading
): ActiveSession => {
  const temp = reading.temp;
  const takeSample =
    isPlausibleTemp(temp) &&
    reading.time - session.lastSampleAt >=
      (session.fine ? FINE_SAMPLE_INTERVAL_MS : SAMPLE_INTERVAL_MS);
  const newDraws = Math.max(0, (reading.draws ?? 0) - session.drawCount);
  return {
    ...session,
    drawCount: Math.max(session.drawCount, reading.draws ?? 0),
    drawTimes:
      newDraws > 0
        ? [...session.drawTimes, ...Array(newDraws).fill(reading.time)]
        : session.drawTimes,
    lastTarget: reading.target,
    targetChanges:
      reading.target !== session.lastTarget
        ? [...session.targetChanges, [reading.time, reading.target]]
        : session.targetChanges,
    batteryStart:
      session.batteryStart ??
      (isPercent(reading.battery) ? reading.battery : null),
    batteryEnd: isPercent(reading.battery)
      ? reading.battery
      : session.batteryEnd,
    registers: reading.registers ?? session.registers,
    maxTarget: Math.max(session.maxTarget, reading.target),
    peakTemp: maxTemp(session.peakTemp, temp),
    reachedAt:
      session.reachedAt ?? (reading.reached ? reading.time : session.reachedAt),
    pumpCycles:
      session.pumpCycles + (reading.pumping && !session.wasPumping ? 1 : 0),
    wasPumping: reading.pumping,
    lastSampleAt: takeSample ? reading.time : session.lastSampleAt,
    samples:
      takeSample && isPlausibleTemp(temp)
        ? [...session.samples, [reading.time, temp]]
        : session.samples,
  };
};

/** Keeps every n-th point so that at most `max` remain, always with the last */
export const downsample = <T>(points: T[], max: number): T[] => {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from(
    { length: max },
    (_, index) => points[Math.round(index * step)]
  );
};

/** The stored session, or null if it was too short to keep */
export const finishSession = (
  session: ActiveSession,
  device: string,
  endedAt: number,
  id: string
): Session | null => {
  const durationSeconds = Math.round((endedAt - session.startedAt) / 1000);
  if (durationSeconds < MIN_SESSION_SECONDS) return null;
  return {
    id,
    device,
    startedAt: session.startedAt,
    durationSeconds,
    maxTarget: session.maxTarget,
    peakTemp: session.peakTemp,
    heatUpSeconds:
      session.reachedAt === null
        ? null
        : Math.round((session.reachedAt - session.startedAt) / 1000),
    pumpCycles: session.pumpCycles,
    samples: downsample(
      session.samples,
      session.fine ? MAX_FINE_SESSION_POINTS : MAX_SESSION_POINTS
    ).map(([time, temp]) => [
      Math.round((time - session.startedAt) / 1000),
      temp,
    ]),
    ...extraFields(session),
  };
};

/** Only what was recorded, so sessions of other devices stay as they were */
const extraFields = (session: ActiveSession): Partial<Session> => {
  const seconds = (time: number) =>
    Math.round((time - session.startedAt) / 1000);
  const extra: Partial<Session> = {};
  if (session.drawTimes.length > 0) {
    extra.draws = session.drawTimes.map(seconds);
  }
  if (session.targetChanges.length > 0) {
    extra.targets = [
      [0, session.initialTarget],
      ...session.targetChanges.map(([time, target]): [number, number] => [
        seconds(time),
        target,
      ]),
    ];
  }
  if (session.batteryStart !== null) {
    extra.batteryStart = session.batteryStart;
    extra.batteryEnd = session.batteryEnd;
  }
  if (session.odometerMinutes !== null) {
    extra.odometerMinutes = session.odometerMinutes;
  }
  if (session.registers) extra.registers = session.registers;
  return extra;
};

export interface HistorySummary {
  sessionsLastWeek: number;
  secondsLastWeek: number;
  averageHeatUpSeconds: number | null;
}

export const summarize = (sessions: Session[], now: number): HistorySummary => {
  const lastWeek = sessions.filter((s) => now - s.startedAt < 7 * DAY_MS);
  const heatUps = lastWeek
    .map((s) => s.heatUpSeconds)
    .filter((seconds): seconds is number => seconds !== null);
  return {
    sessionsLastWeek: lastWeek.length,
    secondsLastWeek: lastWeek.reduce((sum, s) => sum + s.durationSeconds, 0),
    averageHeatUpSeconds:
      heatUps.length === 0
        ? null
        : Math.round(heatUps.reduce((sum, s) => sum + s, 0) / heatUps.length),
  };
};

/**
 * Drops "unknown" markers that earlier versions stored as temperatures
 * (a Venty reports 0x8000, which read as 3277 °C)
 */
export const sanitizeSession = (session: Session): Session =>
  isPlausibleTemp(session.peakTemp) &&
  session.samples.every(([, temp]) => isPlausibleTemp(temp))
    ? session
    : {
        ...session,
        peakTemp: isPlausibleTemp(session.peakTemp) ? session.peakTemp : null,
        samples: session.samples.filter(([, temp]) => isPlausibleTemp(temp)),
      };

/** Newest first, capped so storage stays small */
export const addSession = (sessions: Session[], session: Session) =>
  [session, ...sessions].slice(0, MAX_STORED_SESSIONS);

const csvField = (value: string | number | null) => {
  const text = value === null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const sessionsToCsv = (sessions: Session[]) =>
  [
    [
      "start",
      "device",
      "duration_s",
      "target_c",
      "peak_c",
      "heat_up_s",
      "pump_cycles",
      "draws",
      "battery_start",
      "battery_end",
      "odometer_min",
      "battery_status_1",
      "battery_status_2",
      "system_status",
    ],
    ...sessions.map((s) => [
      new Date(s.startedAt).toISOString(),
      s.device,
      s.durationSeconds,
      s.maxTarget,
      s.peakTemp,
      s.heatUpSeconds,
      s.pumpCycles,
      s.draws?.length ?? null,
      s.batteryStart ?? null,
      s.batteryEnd ?? null,
      s.odometerMinutes ?? null,
      s.registers?.[0] ?? null,
      s.registers?.[1] ?? null,
      s.registers?.[2] ?? null,
    ]),
  ]
    .map((row) => row.map(csvField).join(","))
    .join("\n");
