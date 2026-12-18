import { describe, expect, it } from "vitest";
import {
  createDrawDetector,
  createRampEngine,
  DEFAULT_RAMP_CONFIG,
  drawWeight,
  normalizeRampConfig,
  type RampConfig,
} from "./ramp";

// ---------------------------------------------------------------------------
// A simple simulated Crafty oven: heats towards the target at a limited rate,
// cools slowly when the target is lowered, and loses heat while someone draws
// ---------------------------------------------------------------------------

const HEAT_RATE = 1.2; // °C per second at full power
const COOL_RATE = 0.3; // °C per second with the heater off
const DRAW_SECONDS = 3;

interface Draw {
  /** Seconds since the start of the simulation */
  at: number;
  /** How far the temperature falls, °C */
  depth: number;
}

// Small repeatable "noise" so the tests do not depend on a random generator
const wobble = (second: number, size: number) =>
  Math.sin(second * 1.7) * size * 0.6 + Math.sin(second * 0.37) * size * 0.4;

const createOven = (start: number, target: number) => {
  let temp = start;
  let goal = target;
  return {
    setTarget: (celsius: number) => {
      goal = celsius;
    },
    get target() {
      return goal;
    },
    /** Advance one second; `drawDepth` > 0 while a draw is on */
    step(second: number, drawDepth: number, noise: number) {
      if (drawDepth > 0) {
        temp -= drawDepth / DRAW_SECONDS + HEAT_RATE;
      }
      if (goal > temp) temp = Math.min(goal, temp + HEAT_RATE);
      else temp = Math.max(goal, temp - COOL_RATE);
      return temp + wobble(second, noise);
    },
  };
};

const config = (patch: Partial<RampConfig> = {}): RampConfig =>
  normalizeRampConfig({ ...DEFAULT_RAMP_CONFIG, ...patch });

/** Runs the engine against the oven for `seconds`, with scripted draws */
const simulate = (options: {
  seconds: number;
  draws: Draw[];
  config?: Partial<RampConfig>;
  noise?: number;
  startTemp?: number;
}) => {
  const cfg = config(options.config);
  const oven = createOven(options.startTemp ?? 25, cfg.startTemp);
  const sent: number[] = [];
  const engine = createRampEngine({
    config: () => cfg,
    setTarget: (celsius) => {
      sent.push(celsius);
      oven.setTarget(celsius);
    },
    onChange: () => {},
  });
  engine.start(0);
  for (let second = 1; second <= options.seconds; second++) {
    const draw = options.draws.find(
      (d) => second >= d.at && second < d.at + DRAW_SECONDS
    );
    const temp = oven.step(second, draw?.depth ?? 0, options.noise ?? 0);
    const now = second * 1000;
    engine.heater(true, now);
    engine.temperature(temp, now);
    engine.tick(now);
  }
  return { engine, sent, oven, snapshot: engine.snapshot() };
};

// ---------------------------------------------------------------------------

describe("normalizeRampConfig", () => {
  it("keeps good values", () => {
    expect(normalizeRampConfig(DEFAULT_RAMP_CONFIG)).toEqual(
      DEFAULT_RAMP_CONFIG
    );
  });

  it("fills in the defaults", () => {
    expect(normalizeRampConfig(null)).toEqual(DEFAULT_RAMP_CONFIG);
    expect(normalizeRampConfig({})).toEqual(DEFAULT_RAMP_CONFIG);
  });

  it("clamps values to what the device accepts", () => {
    const result = normalizeRampConfig({
      startTemp: 500,
      maxTemp: 999,
      stepPerDraw: -3,
      drawDip: 0,
    });
    expect(result.startTemp).toBe(210);
    expect(result.maxTemp).toBe(210);
    expect(result.stepPerDraw).toBe(0.5);
    expect(result.drawDip).toBe(1);
  });

  it("never lets the maximum be below the start", () => {
    const result = normalizeRampConfig({ startTemp: 190, maxTemp: 170 });
    expect(result.maxTemp).toBe(190);
  });

  it("ignores values that are not numbers", () => {
    const result = normalizeRampConfig({
      startTemp: Number.NaN,
      stepPerDraw: "x" as unknown as number,
      idleAction: "explode" as unknown as "hold",
    });
    expect(result.startTemp).toBe(DEFAULT_RAMP_CONFIG.startTemp);
    expect(result.stepPerDraw).toBe(DEFAULT_RAMP_CONFIG.stepPerDraw);
    expect(result.idleAction).toBe("hold");
  });
});

describe("drawWeight", () => {
  it("scales with the size of the draw, between half and double", () => {
    const cfg = config({ strongDraw: 8 });
    expect(drawWeight(cfg, 8)).toBe(1);
    expect(drawWeight(cfg, 4)).toBe(0.5);
    expect(drawWeight(cfg, 1)).toBe(0.5);
    expect(drawWeight(cfg, 16)).toBe(2);
    expect(drawWeight(cfg, 40)).toBe(2);
  });

  it("is always 1 when scaling is off", () => {
    const cfg = config({ scaleByStrength: false });
    expect(drawWeight(cfg, 1)).toBe(1);
    expect(drawWeight(cfg, 30)).toBe(1);
  });
});

describe("draw detector", () => {
  const feed = (
    detector: ReturnType<typeof createDrawDetector>,
    temps: number[]
  ) =>
    temps.flatMap((temp, index) => {
      const event = detector.update(temp, index * 1000);
      return event ? [event] : [];
    });

  it("sees nothing in a steady temperature", () => {
    const detector = createDrawDetector(() => 3);
    expect(feed(detector, Array(120).fill(180))).toEqual([]);
  });

  it("finds one draw and measures its depth", () => {
    const detector = createDrawDetector(() => 3);
    const temps = [
      ...Array(20).fill(180),
      178,
      174,
      172,
      175,
      178,
      180,
      ...Array(10).fill(180),
    ];
    const events = feed(detector, temps);
    expect(events).toHaveLength(1);
    expect(events[0].depth).toBeCloseTo(8, 5);
    expect(events[0].peak).toBe(180);
    expect(events[0].valley).toBe(172);
  });

  it("ignores a dip smaller than the threshold", () => {
    const detector = createDrawDetector(() => 3);
    const temps = [
      ...Array(20).fill(180),
      178.5,
      177.5,
      178.5,
      ...Array(10).fill(180),
    ];
    expect(feed(detector, temps)).toEqual([]);
  });

  it("counts two separate draws as two", () => {
    const detector = createDrawDetector(() => 3);
    const draw = [177, 174, 176, 179, 180];
    const temps = [
      ...Array(15).fill(180),
      ...draw,
      ...Array(15).fill(180),
      ...draw,
      ...Array(5).fill(180),
    ];
    expect(feed(detector, temps)).toHaveLength(2);
  });

  it("does not count a slow drift as a draw", () => {
    const detector = createDrawDetector(() => 3);
    // 0.05 °C per second for 10 minutes: far slower than a draw
    const temps = Array.from({ length: 600 }, (_, i) => 180 - i * 0.05);
    expect(feed(detector, temps)).toEqual([]);
  });

  it("can be told to ignore dips for a while", () => {
    const detector = createDrawDetector(() => 3);
    detector.update(180, 0);
    detector.suppressUntil(10_000);
    const events = [170, 165, 168, 172].flatMap((temp, i) => {
      const event = detector.update(temp, 1000 + i * 1000);
      return event ? [event] : [];
    });
    expect(events).toEqual([]);
  });

  it("starts over after a gap in the readings", () => {
    const detector = createDrawDetector(() => 3);
    detector.update(180, 0);
    detector.update(180, 1000);
    // Connection hiccup: the next reading is far lower, but nothing was seen
    expect(detector.update(170, 60_000)).toBeNull();
    expect(detector.snapshot().inDraw).toBe(false);
  });
});

describe("ramp engine", () => {
  it("starts by sending the start temperature", () => {
    const { sent } = simulate({ seconds: 1, draws: [] });
    expect(sent[0]).toBe(180);
  });

  it("waits for the oven to reach temperature before it listens", () => {
    // Early in the heat-up the oven is far below the target
    const early = simulate({ seconds: 30, draws: [] });
    expect(early.snapshot.phase).toBe("heating");
    const later = simulate({ seconds: 200, draws: [] });
    expect(later.snapshot.phase).toBe("running");
  });

  it("raises the target by one step for a normal draw", () => {
    const result = simulate({
      seconds: 400,
      draws: [{ at: 250, depth: 8 }],
    });
    expect(result.snapshot.draws).toBe(1);
    expect(result.snapshot.target).toBeCloseTo(182, 0);
    expect(result.sent[result.sent.length - 1]).toBe(182);
  });

  it("raises more for a big draw and less for a small one", () => {
    const big = simulate({ seconds: 400, draws: [{ at: 250, depth: 16 }] });
    expect(big.snapshot.target).toBeGreaterThan(183.5);
    const small = simulate({ seconds: 400, draws: [{ at: 250, depth: 4 }] });
    expect(small.snapshot.draws).toBe(1);
    expect(small.snapshot.target).toBeLessThan(181.5);
    expect(small.snapshot.target).toBeGreaterThan(180);
  });

  it("uses the same step for every draw when scaling is off", () => {
    const result = simulate({
      seconds: 400,
      config: { scaleByStrength: false, stepPerDraw: 3 },
      draws: [
        { at: 220, depth: 4 },
        { at: 300, depth: 14 },
      ],
    });
    expect(result.snapshot.draws).toBe(2);
    expect(result.snapshot.target).toBeCloseTo(186, 5);
  });

  it("follows a whole session of draws without missing or inventing any", () => {
    const draws = Array.from({ length: 12 }, (_, i) => ({
      at: 220 + i * 25,
      depth: 8,
    }));
    const result = simulate({
      seconds: 220 + 12 * 25 + 60,
      config: { drawDip: 3, stepPerDraw: 2 },
      draws,
      noise: 0.4,
    });
    expect(result.snapshot.draws).toBe(12);
    expect(result.snapshot.target).toBeGreaterThan(202);
    expect(result.snapshot.target).toBeLessThan(206);
  });

  it("stays quiet when the temperature only wobbles", () => {
    const result = simulate({ seconds: 900, draws: [], noise: 0.5 });
    expect(result.snapshot.draws).toBe(0);
    expect(result.snapshot.target).toBe(180);
  });

  it("never goes above the maximum", () => {
    const draws = Array.from({ length: 40 }, (_, i) => ({
      at: 220 + i * 20,
      depth: 12,
    }));
    const result = simulate({
      seconds: 220 + 40 * 20 + 30,
      config: { maxTemp: 195 },
      draws,
    });
    expect(Math.max(...result.sent)).toBeLessThanOrEqual(195);
    expect(result.snapshot.target).toBe(195);
  });

  it("never sends more than the Crafty's own limit", () => {
    const draws = Array.from({ length: 80 }, (_, i) => ({
      at: 220 + i * 20,
      depth: 14,
    }));
    const result = simulate({
      seconds: 220 + 80 * 20 + 30,
      config: { maxTemp: 210, stepPerDraw: 10 },
      draws,
    });
    expect(Math.max(...result.sent)).toBeLessThanOrEqual(210);
  });

  it("steps aside when the user changes the temperature", () => {
    const sent: number[] = [];
    const engine = createRampEngine({
      config: () => config(),
      setTarget: (c) => sent.push(c),
      onChange: () => {},
    });
    engine.start(0);
    engine.userTarget(195);
    expect(engine.snapshot().phase).toBe("paused");
    expect(engine.snapshot().reason).toBe("manual");
    engine.temperature(180, 1000);
    engine.tick(2000);
    expect(sent).toEqual([180]);
  });

  it("does not mistake its own target for a manual change", () => {
    const engine = createRampEngine({
      config: () => config(),
      setTarget: () => {},
      onChange: () => {},
    });
    engine.start(0);
    engine.userTarget(180);
    expect(engine.snapshot().phase).toBe("heating");
  });

  it("stops when the heater goes off, after a short grace period", () => {
    const engine = createRampEngine({
      config: () => config(),
      setTarget: () => {},
      onChange: () => {},
    });
    engine.start(0);
    engine.heater(false, 2000);
    expect(engine.snapshot().phase).toBe("heating");
    engine.heater(false, 20_000);
    expect(engine.snapshot().phase).toBe("off");
    expect(engine.snapshot().reason).toBe("heaterOff");
  });

  it("can be stopped, and then ignores everything", () => {
    const sent: number[] = [];
    const engine = createRampEngine({
      config: () => config(),
      setTarget: (c) => sent.push(c),
      onChange: () => {},
    });
    engine.start(0);
    engine.stop();
    engine.temperature(180, 1000);
    engine.tick(5000);
    expect(engine.snapshot().phase).toBe("off");
    expect(sent).toEqual([180]);
  });

  it("holds the temperature when idle if told to", () => {
    const result = simulate({
      seconds: 700,
      config: { idleAction: "hold", idleSeconds: 30, stepPerDraw: 4 },
      draws: [{ at: 220, depth: 8 }],
    });
    expect(result.snapshot.target).toBeCloseTo(184, 0);
  });

  it("cools back to the start temperature when idle, without false draws", () => {
    const result = simulate({
      seconds: 900,
      config: { idleAction: "cool", idleSeconds: 30, stepPerDraw: 4 },
      draws: [
        { at: 220, depth: 8 },
        { at: 240, depth: 8 },
        { at: 260, depth: 8 },
      ],
    });
    // Three real draws, then it cools back down and does not count the
    // oven's own cooling as more draws
    expect(result.snapshot.draws).toBe(3);
    expect(result.snapshot.target).toBe(180);
  });

  it("adds a slow creep on top of the draws when asked", () => {
    const result = simulate({
      seconds: 600,
      config: { timeRamp: 2 },
      draws: [],
    });
    // About ten minutes minus the heat-up at 2 °C per minute
    expect(result.snapshot.target).toBeGreaterThan(185);
    expect(result.snapshot.target).toBeLessThanOrEqual(210);
  });

  it("reports what it did through onChange", () => {
    const changes: string[] = [];
    const engine = createRampEngine({
      config: () => config(),
      setTarget: () => {},
      onChange: (s) => changes.push(s.phase),
    });
    engine.start(0);
    engine.temperature(180, 1000);
    engine.stop();
    expect(changes).toEqual(["heating", "running", "off"]);
  });
});
