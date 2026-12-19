/**
 * Ramp mode and battery health settings, stored per browser. They are plain
 * module state with a signal for the screens: the device store reads the
 * current values at the moment it needs them.
 */

import { createSignal } from "solid-js";
import {
  type BatteryConfig,
  DEFAULT_BATTERY_CONFIG,
  normalizeBatteryConfig,
} from "./batteryHealth";
import {
  DEFAULT_RAMP_CONFIG,
  normalizeRampConfig,
  type RampConfig,
} from "./ramp";

const RAMP_KEY = "craftyRampConfig";
const BATTERY_KEY = "craftyBatteryConfig";

const load = <T>(
  key: string,
  normalize: (raw: Partial<T>) => T,
  fallback: T
) => {
  try {
    const text = localStorage.getItem(key);
    return text ? normalize(JSON.parse(text) as Partial<T>) : fallback;
  } catch {
    // Unreadable or unavailable storage: start from the defaults
    return fallback;
  }
};

const save = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable (private mode); the setting is then lost
  }
};

let currentRamp = load(RAMP_KEY, normalizeRampConfig, DEFAULT_RAMP_CONFIG);
const [rampSignal, setRampSignal] = createSignal<RampConfig>(currentRamp);

let currentBattery = load(
  BATTERY_KEY,
  normalizeBatteryConfig,
  DEFAULT_BATTERY_CONFIG
);
const [batterySignal, setBatterySignal] =
  createSignal<BatteryConfig>(currentBattery);

/** For screens: updates when a setting changes */
export const rampConfig = () => rampSignal();
/** For the device logic: always the latest value, even inside an update */
export const currentRampConfig = () => currentRamp;

export const updateRampConfig = (patch: Partial<RampConfig>) => {
  currentRamp = normalizeRampConfig({ ...currentRamp, ...patch });
  setRampSignal(currentRamp);
  save(RAMP_KEY, currentRamp);
};

export const resetRampConfig = () => updateRampConfig(DEFAULT_RAMP_CONFIG);

export const batteryConfig = () => batterySignal();
export const currentBatteryConfig = () => currentBattery;

export const updateBatteryConfig = (patch: Partial<BatteryConfig>) => {
  currentBattery = normalizeBatteryConfig({ ...currentBattery, ...patch });
  setBatterySignal(currentBattery);
  save(BATTERY_KEY, currentBattery);
};

export const resetBatteryConfig = () =>
  updateBatteryConfig(DEFAULT_BATTERY_CONFIG);

const QUICK_STEP_KEY = "craftyQuickStep";
export const QUICK_STEP_LIMITS = { min: 1, max: 20, step: 1 };
export const DEFAULT_QUICK_STEP = 5;

const loadQuickStep = () => {
  try {
    const value = Number(localStorage.getItem(QUICK_STEP_KEY));
    return Number.isInteger(value) &&
      value >= QUICK_STEP_LIMITS.min &&
      value <= QUICK_STEP_LIMITS.max
      ? value
      : DEFAULT_QUICK_STEP;
  } catch {
    return DEFAULT_QUICK_STEP;
  }
};

const [quickStepSignal, setQuickStepSignal] = createSignal(loadQuickStep());

/** Degrees the big −/+ buttons on the main screen change the target by */
export const quickStep = () => quickStepSignal();

export const setQuickStep = (value: number) => {
  const clamped = Math.min(
    QUICK_STEP_LIMITS.max,
    Math.max(QUICK_STEP_LIMITS.min, Math.round(value))
  );
  setQuickStepSignal(clamped);
  save(QUICK_STEP_KEY, clamped);
};
