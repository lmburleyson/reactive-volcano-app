/**
 * Ramp mode for the Crafty: starts at a low temperature and raises the target
 * step by step as the user draws. The Crafty has no draw sensor, so a draw is
 * recognised by the dip it causes in the oven temperature.
 *
 * Everything here is plain logic without Bluetooth or UI, so it can be unit
 * tested. Time is always passed in (ms), never read from the clock.
 */

import { Limits } from "./protocol";

export type IdleAction = "hold" | "cool";

export interface RampConfig {
  /** First target of a ramp session, °C */
  startTemp: number;
  /** The ramp never goes above this, °C */
  maxTemp: number;
  /** How much one normal draw raises the target, °C */
  stepPerDraw: number;
  /** Bigger draws raise the target more, smaller draws less */
  scaleByStrength: boolean;
  /** Temperature drop below the oven's steady level that counts as a draw, °C */
  drawDip: number;
  /** A drop of this size counts as a full-strength draw, °C */
  strongDraw: number;
  /** Extra °C per minute that is added on top of the draws, 0 = off */
  timeRamp: number;
  /** What to do when nobody draws for a while */
  idleAction: IdleAction;
  /** How long without a draw counts as idle, seconds */
  idleSeconds: number;
  /** Starting a ramp session also switches the heater on */
  autoHeater: boolean;
}

export const RampLimits = {
  startTemp: { min: Limits.MIN_TEMP, max: Limits.MAX_TEMP, step: 1 },
  maxTemp: { min: Limits.MIN_TEMP, max: Limits.MAX_TEMP, step: 1 },
  stepPerDraw: { min: 0.5, max: 10, step: 0.5 },
  drawDip: { min: 1, max: 12, step: 0.5 },
  strongDraw: { min: 2, max: 25, step: 1 },
  timeRamp: { min: 0, max: 5, step: 0.5 },
  idleSeconds: { min: 15, max: 300, step: 15 },
} as const;

export const DEFAULT_RAMP_CONFIG: RampConfig = {
  startTemp: 180,
  maxTemp: 210,
  stepPerDraw: 2,
  scaleByStrength: true,
  drawDip: 3,
  strongDraw: 8,
  timeRamp: 0,
  idleAction: "hold",
  idleSeconds: 60,
  autoHeater: true,
};

export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

const finiteOr = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** Fixes anything out of range, so a bad stored value can never reach the device */
export const normalizeRampConfig = (
  input: Partial<RampConfig> | null | undefined
): RampConfig => {
  const raw = { ...DEFAULT_RAMP_CONFIG, ...(input ?? {}) };
  const within = (key: keyof typeof RampLimits) =>
    clamp(
      finiteOr(raw[key], DEFAULT_RAMP_CONFIG[key]),
      RampLimits[key].min,
      RampLimits[key].max
    );
  const startTemp = Math.round(within("startTemp"));
  const maxTemp = Math.max(startTemp, Math.round(within("maxTemp")));
  return {
    startTemp,
    maxTemp,
    stepPerDraw: within("stepPerDraw"),
    scaleByStrength: raw.scaleByStrength !== false,
    drawDip: within("drawDip"),
    strongDraw: within("strongDraw"),
    timeRamp: within("timeRamp"),
    idleAction: raw.idleAction === "cool" ? "cool" : "hold",
    idleSeconds: Math.round(within("idleSeconds")),
    autoHeater: raw.autoHeater !== false,
  };
};

// ---------------------------------------------------------------------------
// Draw detection
// ---------------------------------------------------------------------------

export interface DrawEvent {
  startedAt: number;
  endedAt: number;
  /** Steady level before the draw, °C */
  peak: number;
  /** Lowest temperature during the draw, °C */
  valley: number;
  /** peak - valley, °C */
  depth: number;
}

// The oven has to come back this far (or half the dip if that is more) from
// the lowest point before the draw counts as over
const MIN_RECOVERY = 1;
// A "draw" longer than this is a slow temperature drift, not a draw
const MAX_DRAW_MS = 25_000;
// The steady level is the highest reading of this many recent milliseconds, so
// a slow drift in temperature can never look like a draw
const PEAK_WINDOW_MS = 12_000;
// Samples further apart than this start the detection from scratch
const MAX_GAP_MS = 15_000;
// A second dip right after a draw is the same draw wobbling
const REFRACTORY_MS = 1_500;

export interface DrawDetector {
  /** Feed one temperature reading; returns the draw that just ended, if any */
  update(temp: number, time: number): DrawEvent | null;
  /** Ignore dips until `time`, e.g. after the target was lowered */
  suppressUntil(time: number): void;
  reset(): void;
  /** For the tuning readout */
  snapshot(): { peak: number | null; inDraw: boolean; valley: number | null };
}

/**
 * Peak and valley detector: remembers the highest recent temperature and calls
 * it a draw when the temperature falls `dip` below it and then recovers.
 */
export const createDrawDetector = (dip: () => number): DrawDetector => {
  let mode: "seek" | "draw" = "seek";
  let peak: number | null = null;
  let recent: { time: number; temp: number }[] = [];
  let valley = 0;
  let drawStart = 0;
  let lastTime: number | null = null;
  let lastEnd = Number.NEGATIVE_INFINITY;
  let suppressed = Number.NEGATIVE_INFINITY;

  const reset = () => {
    mode = "seek";
    peak = null;
    recent = [];
    lastTime = null;
  };

  return {
    reset,
    suppressUntil(time) {
      suppressed = Math.max(suppressed, time);
      mode = "seek";
      peak = null;
      recent = [];
    },
    snapshot: () => ({
      peak,
      inDraw: mode === "draw",
      valley: mode === "draw" ? valley : null,
    }),
    update(temp, time) {
      if (!Number.isFinite(temp)) return null;
      if (lastTime !== null && time - lastTime > MAX_GAP_MS) reset();
      lastTime = time;

      if (time < suppressed) {
        mode = "seek";
        recent = [{ time, temp }];
        peak = temp;
        return null;
      }

      if (mode === "seek") {
        recent.push({ time, temp });
        recent = recent.filter((r) => time - r.time <= PEAK_WINDOW_MS);
        peak = Math.max(...recent.map((r) => r.temp));
        if (peak - temp >= dip() && time - lastEnd >= REFRACTORY_MS) {
          mode = "draw";
          valley = temp;
          drawStart = time;
        }
        return null;
      }

      valley = Math.min(valley, temp);
      const recovery = Math.max(MIN_RECOVERY, dip() * 0.5);
      if (temp - valley >= recovery || time - drawStart > MAX_DRAW_MS) {
        const event: DrawEvent = {
          startedAt: drawStart,
          endedAt: time,
          peak: peak ?? temp,
          valley,
          depth: (peak ?? temp) - valley,
        };
        mode = "seek";
        // Measure the next draw from the level the oven came back to
        peak = temp;
        recent = [{ time, temp }];
        lastEnd = time;
        return event;
      }
      return null;
    },
  };
};

// ---------------------------------------------------------------------------
// Ramp engine
// ---------------------------------------------------------------------------

export type RampPhase =
  | "off"
  /** Heating up to the start temperature */
  | "heating"
  /** At temperature, watching for draws */
  | "running"
  /** Stopped because the user changed the temperature by hand */
  | "paused";

export type RampStopReason = "user" | "heaterOff" | "manual" | "disconnected";

export interface RampSnapshot {
  phase: RampPhase;
  /** Target the ramp is aiming for, °C; may be fractional */
  target: number;
  draws: number;
  lastDraw: { at: number; depth: number; step: number } | null;
  startedAt: number | null;
  /** Why the ramp is not running */
  reason: RampStopReason | null;
  /** Detector state for the tuning readout */
  peak: number | null;
  current: number | null;
}

export interface RampDeps {
  config: () => RampConfig;
  /** Send a new target (whole °C) to the device */
  setTarget: (celsius: number) => void;
  onChange: (snapshot: RampSnapshot) => void;
}

// "At temperature" means within this of the ramp's target
const AT_TEMPERATURE_BAND = 2;
// The heater register can lag a moment behind the start command
const HEATER_GRACE_MS = 8_000;
const COOL_INTERVAL_MS = 15_000;
const SUPPRESS_AFTER_COOL_MS = 20_000;

const OFF: RampSnapshot = {
  phase: "off",
  target: 0,
  draws: 0,
  lastDraw: null,
  startedAt: null,
  reason: null,
  peak: null,
  current: null,
};

export const drawWeight = (config: RampConfig, depth: number) =>
  config.scaleByStrength ? clamp(depth / config.strongDraw, 0.5, 2) : 1;

export const createRampEngine = (deps: RampDeps) => {
  let snap: RampSnapshot = { ...OFF };
  let lastSent: number | null = null;
  let lastTick: number | null = null;
  let lastActivity = 0;
  let lastCool = 0;
  const detector = createDrawDetector(() => deps.config().drawDip);

  const publish = (patch: Partial<RampSnapshot>) => {
    snap = { ...snap, ...patch };
    deps.onChange(snap);
  };

  const ceiling = () => {
    const config = deps.config();
    return Math.min(config.maxTemp, Limits.MAX_TEMP);
  };

  /** Sends the target to the device when its whole-degree value changed */
  const send = () => {
    const value = Math.round(snap.target);
    if (value === lastSent) return;
    lastSent = value;
    deps.setTarget(value);
  };

  const stopWith = (phase: "off" | "paused", reason: RampStopReason) => {
    detector.reset();
    publish({ phase, reason });
  };

  return {
    snapshot: () => snap,

    /** Begin a ramp session: sets the start temperature */
    start(now: number) {
      const config = deps.config();
      detector.reset();
      lastTick = now;
      lastActivity = now;
      lastCool = now;
      lastSent = null;
      snap = {
        ...OFF,
        phase: "heating",
        target: config.startTemp,
        startedAt: now,
      };
      send();
      deps.onChange(snap);
    },

    stop(reason: RampStopReason = "user") {
      if (snap.phase === "off") return;
      stopWith("off", reason);
    },

    /** The user (not the ramp) set a target; the ramp steps aside */
    userTarget(celsius: number) {
      if (snap.phase !== "heating" && snap.phase !== "running") return;
      if (Math.round(celsius) === lastSent) return;
      stopWith("paused", "manual");
    },

    /** Heater state from the device registers */
    heater(heating: boolean, now: number) {
      if (snap.phase !== "heating" && snap.phase !== "running") return;
      if (heating) return;
      if (snap.startedAt !== null && now - snap.startedAt < HEATER_GRACE_MS) {
        return;
      }
      stopWith("off", "heaterOff");
    },

    /** One temperature reading in °C, as precise as the device reports it */
    temperature(temp: number, now: number) {
      if (snap.phase === "off" || snap.phase === "paused") return;
      const peak = detector.snapshot().peak;

      if (snap.phase === "heating") {
        if (Math.abs(temp - snap.target) <= AT_TEMPERATURE_BAND) {
          detector.reset();
          lastActivity = now;
          publish({ phase: "running", current: temp, peak: temp });
        } else {
          publish({ current: temp, peak });
        }
        return;
      }

      const draw = detector.update(temp, now);
      if (!draw) {
        publish({ current: temp, peak: detector.snapshot().peak });
        return;
      }
      const config = deps.config();
      const step = config.stepPerDraw * drawWeight(config, draw.depth);
      lastActivity = now;
      snap = {
        ...snap,
        target: Math.min(ceiling(), snap.target + step),
        draws: snap.draws + 1,
        lastDraw: { at: now, depth: draw.depth, step },
        current: temp,
        peak: detector.snapshot().peak,
      };
      send();
      deps.onChange(snap);
    },

    /** Call about once a second while a ramp session is on */
    tick(now: number) {
      const previous = lastTick ?? now;
      lastTick = now;
      if (snap.phase !== "running") return;
      const config = deps.config();
      const idle = now - lastActivity > config.idleSeconds * 1000;

      if (config.idleAction === "cool" && idle) {
        if (
          snap.target > config.startTemp &&
          now - lastCool >= COOL_INTERVAL_MS
        ) {
          lastCool = now;
          detector.suppressUntil(now + SUPPRESS_AFTER_COOL_MS);
          publish({
            target: Math.max(
              config.startTemp,
              snap.target - config.stepPerDraw
            ),
          });
          send();
        }
        return;
      }

      if (config.timeRamp > 0 && snap.target < ceiling()) {
        const minutes = (now - previous) / 60_000;
        publish({
          target: Math.min(ceiling(), snap.target + config.timeRamp * minutes),
        });
        send();
      }
    },
  };
};

export type RampEngine = ReturnType<typeof createRampEngine>;
