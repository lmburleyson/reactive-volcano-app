import { createRoot, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CraftyDriver,
  CraftyUpdate,
  CraftyUpdateListener,
} from "./driver";
import { ProjectRegisterBit } from "./protocol";
import {
  DEFAULT_RAMP_CONFIG,
  normalizeRampConfig,
  type RampConfig,
} from "./ramp";
import { createCraftyStore } from "./store";

/** A driver that records what the store asks of it and lets the test push readings */
const createFakeDriver = () => {
  let listener: CraftyUpdateListener | undefined;
  const driver = {
    firmwareVersion: "V03.25",
    serialNumber: "CY000000",
    isOldFirmware: false,
    isCraftyPlus: true,
    subscribe: (l: CraftyUpdateListener) => {
      listener = l;
      return () => {
        listener = undefined;
      };
    },
    start: vi.fn(async () => {}),
    setTargetTemperature: vi.fn(async () => {}),
    setBoostTemperature: vi.fn(async () => {}),
    setLedBrightness: vi.fn(async () => {}),
    setAutoOffCountdown: vi.fn(async () => {}),
    setStatusRegister2: vi.fn(async () => {}),
    heaterOn: vi.fn(async () => {}),
    heaterOff: vi.fn(async () => {}),
    factoryReset: vi.fn(async () => {}),
    readDiagnostics: vi.fn(async () => {}),
    readCurrentTemperature: vi.fn(async () => {}),
    readBatteryRegisters: vi.fn(async () => {}),
    dispose: vi.fn(async () => {}),
  } satisfies CraftyDriver;
  return {
    driver,
    push: (update: CraftyUpdate) => listener?.(update),
    /** A temperature notification */
    temp: (celsius: number) =>
      listener?.({
        currentTemp: Math.round(celsius),
        currentTempExact: celsius,
      }),
  };
};

describe("Crafty store with ramp mode", () => {
  let time = 0;
  let dispose: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    time = 0;
  });

  afterEach(() => {
    dispose?.();
    vi.useRealTimers();
  });

  const setup = (config: Partial<RampConfig> = {}) => {
    const fake = createFakeDriver();
    const rampConfig = normalizeRampConfig({
      ...DEFAULT_RAMP_CONFIG,
      ...config,
    });
    let store!: ReturnType<typeof createCraftyStore>;
    createRoot((d) => {
      dispose = d;
      store = createCraftyStore(fake.driver, undefined, {
        rampConfig: () => rampConfig,
        now: () => time,
      });
    });
    return { ...fake, store };
  };

  /** Moves the clock and lets the store's timers and writes run */
  const advance = async (ms: number) => {
    time += ms;
    await vi.advanceTimersByTimeAsync(ms);
    flush();
  };

  /** Feeds a steady temperature once a second */
  const hold = async (
    fake: ReturnType<typeof setup>,
    celsius: number,
    seconds: number
  ) => {
    for (let i = 0; i < seconds; i++) {
      fake.temp(celsius);
      await advance(1000);
    }
  };

  const draw = async (
    fake: ReturnType<typeof setup>,
    level: number,
    depth: number
  ) => {
    for (const temp of [
      level - depth * 0.4,
      level - depth,
      level - depth * 0.6,
      level - depth * 0.2,
      level,
    ]) {
      fake.temp(temp);
      await advance(1000);
    }
  };

  it("starts a ramp session: start temperature, heater on", async () => {
    const fake = setup();
    fake.push({ targetTemp: 195, projectRegister: 0 });
    flush();
    await fake.store.actions.startRamp();
    await advance(500);
    expect(fake.driver.setTargetTemperature).toHaveBeenCalledWith(180);
    expect(fake.driver.heaterOn).toHaveBeenCalledOnce();
    expect(fake.store.ramp.snapshot().phase).toBe("heating");
    expect(fake.store.state.targetTemp).toBe(180);
  });

  it("leaves the heater alone when the setting says so", async () => {
    const fake = setup({ autoHeater: false });
    await fake.store.actions.startRamp();
    expect(fake.driver.heaterOn).not.toHaveBeenCalled();
  });

  it("does not switch on a heater that is already on", async () => {
    const fake = setup();
    fake.push({ projectRegister: ProjectRegisterBit.HEATER_ACTIVE });
    await fake.store.actions.startRamp();
    expect(fake.driver.heaterOn).not.toHaveBeenCalled();
  });

  it("raises the target when it sees a draw and writes it to the device", async () => {
    const fake = setup();
    await fake.store.actions.startRamp();
    fake.push({ projectRegister: ProjectRegisterBit.HEATER_ACTIVE });
    await hold(fake, 180, 20);
    expect(fake.store.ramp.snapshot().phase).toBe("running");

    await draw(fake, 180, 8);
    await hold(fake, 180, 3);
    await advance(500);

    expect(fake.store.ramp.snapshot().draws).toBe(1);
    expect(fake.store.ramp.totalDraws()).toBe(1);
    expect(fake.store.ramp.drawTimes()).toHaveLength(1);
    expect(fake.store.state.targetTemp).toBe(182);
    expect(fake.driver.setTargetTemperature).toHaveBeenLastCalledWith(182);
  });

  it("steps aside when the user changes the temperature", async () => {
    const fake = setup();
    await fake.store.actions.startRamp();
    fake.push({ projectRegister: ProjectRegisterBit.HEATER_ACTIVE });
    await hold(fake, 180, 20);

    fake.store.actions.setTargetTemp(200);
    await advance(500);
    expect(fake.store.ramp.snapshot().phase).toBe("paused");

    await draw(fake, 200, 8);
    await advance(500);
    expect(fake.store.state.targetTemp).toBe(200);
    expect(fake.driver.setTargetTemperature).toHaveBeenLastCalledWith(200);
  });

  it("ends the ramp session when the heater is switched off", async () => {
    const fake = setup();
    await fake.store.actions.startRamp();
    fake.push({ projectRegister: ProjectRegisterBit.HEATER_ACTIVE });
    await hold(fake, 180, 20);
    await fake.store.actions.toggleHeater();
    expect(fake.driver.heaterOff).toHaveBeenCalledOnce();
    expect(fake.store.ramp.snapshot().phase).toBe("off");
  });

  it("ends the ramp session when the device turns the heater off", async () => {
    const fake = setup();
    await fake.store.actions.startRamp();
    fake.push({ projectRegister: ProjectRegisterBit.HEATER_ACTIVE });
    await hold(fake, 180, 20);
    fake.push({ projectRegister: 0 });
    flush();
    expect(fake.store.ramp.snapshot().phase).toBe("off");
    expect(fake.store.ramp.snapshot().reason).toBe("heaterOff");
  });

  it("asks the device for the temperature when no reading arrives", async () => {
    const fake = setup();
    await fake.store.actions.startRamp();
    fake.push({ projectRegister: ProjectRegisterBit.HEATER_ACTIVE });
    await advance(6000);
    expect(fake.driver.readCurrentTemperature).toHaveBeenCalled();
  });

  it("does not poll the device when ramp mode is off", async () => {
    const fake = setup();
    await advance(10_000);
    expect(fake.driver.readCurrentTemperature).not.toHaveBeenCalled();
  });

  it("ignores the device's unknown temperature marker", async () => {
    const fake = setup();
    await fake.store.actions.startRamp();
    fake.push({ projectRegister: ProjectRegisterBit.HEATER_ACTIVE });
    await hold(fake, 180, 20);
    fake.temp(3276.8);
    await hold(fake, 180, 5);
    expect(fake.store.ramp.snapshot().draws).toBe(0);
  });

  it("keeps working after a manual stop and a new start", async () => {
    const fake = setup();
    await fake.store.actions.startRamp();
    fake.push({ projectRegister: ProjectRegisterBit.HEATER_ACTIVE });
    await hold(fake, 180, 20);
    await draw(fake, 180, 8);
    await hold(fake, 180, 3);
    fake.store.actions.stopRamp();
    await fake.store.actions.startRamp();
    await hold(fake, 180, 20);
    await draw(fake, 180, 8);
    await hold(fake, 180, 3);
    // The count of the connection keeps both ramp sessions' draws
    expect(fake.store.ramp.totalDraws()).toBe(2);
  });
});
