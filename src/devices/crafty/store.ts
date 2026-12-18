import { createSignal, createStore, onCleanup } from "solid-js";
import { isPlausibleTemp } from "../../utils/sessionHistory";
import type { AnalysisResult } from "../shared/analysis";
import { createDebouncedWriter } from "../shared/debouncedWriter";
import { currentRampConfig } from "./craftySettings";
import type { CraftyDriver, CraftyUpdate, CraftyValues } from "./driver";
import {
  analyzeCrafty,
  clamp,
  hasBit,
  isHeaterActive,
  isSetpointReached,
  Limits,
  ProjectRegisterBit,
  StatusRegister2Bit,
  withBit,
} from "./protocol";
import { createRampEngine, type RampConfig, type RampSnapshot } from "./ramp";

// Sliders and +/- buttons fire many changes; only the last one is written.
// Values held by the writer are not overwritten by incoming updates.
const WRITE_DEBOUNCE_MS = 300;
const IGNORE_UPDATES_AFTER_WRITE_MS = 1000;

type DebouncedField =
  | "targetTemp"
  | "boostTemp"
  | "ledBrightness"
  | "autoOffCountdown";

export interface CraftyState extends CraftyValues {
  loaded: boolean;
}

export interface CraftyStoreOptions {
  /** The ramp mode settings; the saved ones unless a test passes its own */
  rampConfig?: () => RampConfig;
  now?: () => number;
}

// Without a reading for this long, ramp mode asks the device for one
const STALE_TEMPERATURE_MS = 2_500;
const RAMP_TICK_MS = 1_000;

/**
 * Reactive state for a connected Crafty. Must be called inside a Solid owner
 * (component/provider); starts the driver and unsubscribes on cleanup.
 */
export const createCraftyStore = (
  driver: CraftyDriver,
  /** Told when the first reads fail, so the app can report it */
  onStartFailed?: (error: unknown) => void,
  options: CraftyStoreOptions = {}
) => {
  const now = options.now ?? Date.now;
  const rampConfig = options.rampConfig ?? currentRampConfig;
  const [state, setState] = createStore<CraftyState>({
    loaded: false,
    targetTemp: 0,
    currentTemp: 0,
    currentTempExact: 0,
    boostTemp: 0,
    batteryLevel: 0,
    ledBrightness: 0,
    useHours: 0,
    projectRegister: 0,
    statusRegister2: 0,
    bleFirmwareVersion: null,
    useMinutes: null,
    autoOffCountdown: null,
    autoOffRemaining: null,
    systemStatus: null,
    akkuStatus: null,
    akkuStatus2: null,
  });

  const writer = createDebouncedWriter<DebouncedField>({
    debounceMs: WRITE_DEBOUNCE_MS,
    holdAfterWriteMs: IGNORE_UPDATES_AFTER_WRITE_MS,
  });

  // The latest register values, readable right away (the store only shows a
  // change after the next flush, and ramp mode must not act on old values)
  const latest = { projectRegister: 0 };
  let lastTemperatureAt = 0;
  let readingTemperature = false;

  // --- Ramp mode ----------------------------------------------------------

  // Counts every draw of this connection, so a session keeps its marks when
  // ramp mode is started again
  let totalDraws = 0;
  let countedDraws = 0;
  const [totalDrawCount, setTotalDrawCount] = createSignal(0);
  const [drawTimes, setDrawTimes] = createSignal<number[]>([]);
  const [rampSnapshot, setRampSnapshot] = createSignal<RampSnapshot>({
    phase: "off",
    target: 0,
    draws: 0,
    lastDraw: null,
    startedAt: null,
    reason: null,
    peak: null,
    current: null,
  });

  /** Shows a new target right away and writes it once the changes settle */
  const applyTarget = (celsius: number) => {
    const value = clamp(celsius, Limits.MIN_TEMP, Limits.MAX_TEMP);
    setState((draft) => {
      draft.targetTemp = value;
    });
    writer.schedule("targetTemp", () => driver.setTargetTemperature(value));
  };

  let disposed = false;
  const ramp = createRampEngine({
    config: rampConfig,
    setTarget: applyTarget,
    onChange: (snapshot) => {
      // Cleanup stops the ramp; nothing is left to show it to
      if (disposed) return;
      if (snapshot.draws > countedDraws) {
        const added = snapshot.draws - countedDraws;
        totalDraws += added;
        setTotalDrawCount(totalDraws);
        setDrawTimes((times) => [...times, ...Array(added).fill(now())]);
      }
      countedDraws = snapshot.draws;
      setRampSnapshot(snapshot);
    },
  });

  const handleUpdate = (update: CraftyUpdate) => {
    const next: CraftyUpdate = { ...update };
    for (const field of Object.keys(next) as (keyof CraftyUpdate)[]) {
      if (writer.isHeld(field as DebouncedField)) delete next[field];
    }
    setState((draft) => {
      Object.assign(draft, next);
    });

    const time = now();
    if (next.projectRegister !== undefined) {
      latest.projectRegister = next.projectRegister;
      ramp.heater(isHeaterActive(next.projectRegister), time);
    }
    // An "unknown" marker from the device must not look like a temperature
    if (
      next.currentTempExact !== undefined &&
      isPlausibleTemp(next.currentTempExact)
    ) {
      lastTemperatureAt = time;
      ramp.temperature(next.currentTempExact, time);
    }
  };

  // Ramp mode needs a reading every second or so; when the device sends them
  // rarely, ask for one
  const rampTimer = setInterval(() => {
    const time = now();
    ramp.tick(time);
    const phase = ramp.snapshot().phase;
    if (
      (phase === "heating" || phase === "running") &&
      time - lastTemperatureAt > STALE_TEMPERATURE_MS &&
      !readingTemperature
    ) {
      readingTemperature = true;
      driver
        .readCurrentTemperature()
        .catch(() => {})
        .finally(() => {
          readingTemperature = false;
        });
    }
  }, RAMP_TICK_MS);

  // Subscribe before starting so the initial reads arrive
  const unsubscribe = driver.subscribe(handleUpdate);
  driver
    .start()
    .then(() =>
      setState((draft) => {
        draft.loaded = true;
      })
    )
    .catch((error) => {
      console.error("Crafty start failed:", error);
      onStartFailed?.(error);
    });

  onCleanup(() => {
    disposed = true;
    clearInterval(rampTimer);
    unsubscribe();
    writer.dispose();
  });

  const logError = (action: string) => (error: unknown) =>
    console.error(`Crafty ${action} failed:`, error);

  // Show the change right away; the read-back confirms it
  const setStatusRegister2Bit = (bit: number, set: boolean, action: string) => {
    const value = withBit(state.statusRegister2, bit, set);
    setState((draft) => {
      draft.statusRegister2 = value;
    });
    return driver.setStatusRegister2(value).catch(logError(action));
  };

  const setHeater = (turnOn: boolean) => {
    // Show the new state right away; the project register notification
    // confirms it
    const register = turnOn
      ? latest.projectRegister | ProjectRegisterBit.HEATER_ACTIVE
      : latest.projectRegister & ~ProjectRegisterBit.HEATER_ACTIVE;
    latest.projectRegister = register;
    setState((draft) => {
      draft.projectRegister = register;
    });
    if (!turnOn) ramp.stop("user");
    const command = turnOn ? driver.heaterOn() : driver.heaterOff();
    return command.catch(logError("heater toggle"));
  };

  const actions = {
    /** Target temperature in °C, set by the user: ramp mode steps aside */
    setTargetTemp(celsius: number) {
      ramp.userTarget(celsius);
      applyTarget(celsius);
    },
    /** Boost offset in °C; target + boost must not exceed the maximum */
    setBoostTemp(celsius: number) {
      const value = clamp(
        celsius,
        Limits.MIN_BOOST,
        Math.min(Limits.MAX_BOOST, Limits.MAX_TEMP - state.targetTemp)
      );
      setState((draft) => {
        draft.boostTemp = value;
      });
      writer.schedule("boostTemp", () => driver.setBoostTemperature(value));
    },
    setLedBrightness(value: number) {
      const brightness = clamp(
        value,
        Limits.MIN_BRIGHTNESS,
        Limits.MAX_BRIGHTNESS
      );
      setState((draft) => {
        draft.ledBrightness = brightness;
      });
      writer.schedule("ledBrightness", () =>
        driver.setLedBrightness(brightness)
      );
    },
    setAutoOffCountdown(seconds: number) {
      const value = clamp(seconds, Limits.MIN_AUTO_OFF, Limits.MAX_AUTO_OFF);
      setState((draft) => {
        draft.autoOffCountdown = value;
      });
      writer.schedule("autoOffCountdown", () =>
        driver.setAutoOffCountdown(value)
      );
    },
    toggleHeater() {
      return setHeater(!isHeaterActive(latest.projectRegister));
    },
    /**
     * Starts a ramp session: sets the start temperature and, if the setting
     * says so, switches the heater on
     */
    startRamp() {
      ramp.start(now());
      setDrawTimes([]);
      if (rampConfig().autoHeater && !isHeaterActive(latest.projectRegister)) {
        return setHeater(true);
      }
      return Promise.resolve();
    },
    stopRamp() {
      ramp.stop("user");
    },
    factoryReset() {
      return driver.factoryReset().catch(logError("factory reset"));
    },
    setVibration(enabled: boolean) {
      return setStatusRegister2Bit(
        StatusRegister2Bit.DISABLE_VIBRATION,
        !enabled,
        "vibration"
      );
    },
    setChargeLed(enabled: boolean) {
      return setStatusRegister2Bit(
        StatusRegister2Bit.DISABLE_CHARGE_LED,
        !enabled,
        "charge LED"
      );
    },
    setPermanentBluetooth(enabled: boolean) {
      // "Permanent Bluetooth" maps directly to this bit
      return setStatusRegister2Bit(
        StatusRegister2Bit.ENABLE_AUTO_BLE_SHUTDOWN,
        enabled,
        "permanent bluetooth"
      );
    },
    /** Reads the registers and runs the self-check (not on old firmware) */
    async runAnalysis(): Promise<AnalysisResult> {
      await driver.readDiagnostics();
      return analyzeCrafty({
        projectRegister: state.projectRegister,
        statusRegister2: state.statusRegister2,
        akkuStatus: state.akkuStatus ?? 0,
        akkuStatus2: state.akkuStatus2 ?? 0,
        systemStatus: state.systemStatus ?? 0,
        ledBrightness: state.ledBrightness,
        serialNumber: driver.serialNumber,
        now: new Date(),
      });
    },
    /** Lets the device beep and blink; it stops by itself after ~30 s */
    findMyDevice() {
      if (derived.isFindMyActive()) return Promise.resolve();
      return setStatusRegister2Bit(
        StatusRegister2Bit.FIND_DEVICE,
        true,
        "find my device"
      );
    },
  };

  const derived = {
    isHeaterActive: () => isHeaterActive(state.projectRegister),
    isSetpointReached: () => isSetpointReached(state.statusRegister2),
    isVibrationOn: () =>
      !hasBit(state.statusRegister2, StatusRegister2Bit.DISABLE_VIBRATION),
    isChargeLedOn: () =>
      !hasBit(state.statusRegister2, StatusRegister2Bit.DISABLE_CHARGE_LED),
    isPermanentBluetooth: () =>
      hasBit(
        state.statusRegister2,
        StatusRegister2Bit.ENABLE_AUTO_BLE_SHUTDOWN
      ),
    isFindMyActive: () =>
      hasBit(state.statusRegister2, StatusRegister2Bit.FIND_DEVICE),
  };

  return {
    state,
    actions,
    derived,
    ramp: {
      /** Phase, target, draws and the tuning readout of the ramp session */
      snapshot: rampSnapshot,
      /** Draws counted since connecting, across ramp sessions */
      totalDraws: totalDrawCount,
      /** When the draws of this connection happened, in ms */
      drawTimes,
    },
    firmwareVersion: driver.firmwareVersion,
    isOldFirmware: driver.isOldFirmware,
    isCraftyPlus: driver.isCraftyPlus,
  };
};

export type CraftyStore = ReturnType<typeof createCraftyStore>;
