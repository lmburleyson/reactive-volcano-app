import { describe, expect, it } from "vitest";
import type { Session } from "../../utils/sessionHistory";
import {
  assessBattery,
  batteryLogToCsv,
  batteryPoints,
  DEFAULT_BATTERY_CONFIG,
  MEASURED_BASELINE_SESSIONS,
  normalizeBatteryConfig,
} from "./batteryHealth";

const config = normalizeBatteryConfig({});

/** A session that ran `minutes` and used `drop` percent of the battery */
const session = (
  n: number,
  minutes: number,
  drop: number,
  extra: Partial<Session> = {}
): Session => ({
  id: String(n),
  device: "Crafty+",
  startedAt: n * 86_400_000,
  durationSeconds: minutes * 60,
  maxTarget: 190,
  peakTemp: 190,
  heatUpSeconds: 70,
  pumpCycles: 0,
  samples: [],
  batteryStart: 100,
  batteryEnd: 100 - drop,
  odometerMinutes: 14_000 + n * 30,
  ...extra,
});

describe("normalizeBatteryConfig", () => {
  it("fills in the defaults", () => {
    expect(normalizeBatteryConfig(null)).toEqual(DEFAULT_BATTERY_CONFIG);
  });

  it("clamps junk", () => {
    const result = normalizeBatteryConfig({
      specMinutes: 9999,
      alertBelow: Number.NaN,
      window: 0,
      baseline: "nonsense" as unknown as "spec",
    });
    expect(result.specMinutes).toBe(80);
    expect(result.alertBelow).toBe(DEFAULT_BATTERY_CONFIG.alertBelow);
    expect(result.window).toBe(3);
    expect(result.baseline).toBe("spec");
  });
});

describe("batteryPoints", () => {
  it("turns minutes per percent into a full-charge runtime", () => {
    // 20 min used 50 % -> 40 min for a full charge
    const [point] = batteryPoints([session(1, 20, 50)], config);
    expect(point.fullChargeMinutes).toBeCloseTo(40, 5);
    expect(point.odometerHours).toBeCloseTo((14_000 + 30) / 60, 5);
  });

  it("skips sessions that used too little charge", () => {
    expect(batteryPoints([session(1, 3, 4)], config)).toEqual([]);
  });

  it("skips sessions without battery data and charging sessions", () => {
    const noData = session(1, 20, 50, {
      batteryStart: undefined,
      batteryEnd: undefined,
    });
    const charging = session(2, 20, 50, { batteryStart: 50, batteryEnd: 60 });
    expect(batteryPoints([noData, charging], config)).toEqual([]);
  });

  it("sorts oldest first", () => {
    const points = batteryPoints(
      [session(5, 20, 50), session(2, 20, 50)],
      config
    );
    expect(points.map((p) => p.startedAt)).toEqual([
      2 * 86_400_000,
      5 * 86_400_000,
    ]);
  });
});

describe("assessBattery", () => {
  it("has no estimate without sessions", () => {
    const result = assessBattery([], config);
    expect(result.fullChargeMinutes).toBeNull();
    expect(result.healthPercent).toBeNull();
    expect(result.alert).toBe(false);
  });

  it("compares against the published runtime", () => {
    // Every session suggests 34 min per full charge; spec is 40 min
    const sessions = Array.from({ length: 7 }, (_, i) => session(i, 17, 50));
    const result = assessBattery(sessions, config);
    expect(result.fullChargeMinutes).toBeCloseTo(34, 5);
    expect(result.baselineMinutes).toBe(40);
    expect(result.healthPercent).toBe(85);
    expect(result.alert).toBe(false);
  });

  it("uses the middle value, so one odd session does not move it", () => {
    const sessions = [
      session(1, 17, 50),
      session(2, 17, 50),
      session(3, 17, 50),
      session(4, 5, 10), // looks like 50 min: an outlier
      session(5, 17, 50),
    ];
    const result = assessBattery(sessions, config);
    expect(result.fullChargeMinutes).toBeCloseTo(34, 5);
  });

  it("only looks at the most recent sessions", () => {
    const old = Array.from({ length: 10 }, (_, i) => session(i, 20, 50));
    const recent = Array.from({ length: 7 }, (_, i) => session(20 + i, 15, 50));
    const result = assessBattery([...old, ...recent], config);
    expect(result.fullChargeMinutes).toBeCloseTo(30, 5);
  });

  it("raises an alert below the threshold, but not on very few sessions", () => {
    const weak = Array.from({ length: 5 }, (_, i) => session(i, 14, 50)); // 28 min = 70 %
    expect(assessBattery(weak, config).alert).toBe(true);
    expect(assessBattery(weak.slice(0, 2), config).alert).toBe(false);
  });

  it("can use the first sessions as the baseline", () => {
    const measured = normalizeBatteryConfig({ baseline: "measured" });
    const first = Array.from({ length: MEASURED_BASELINE_SESSIONS }, (_, i) =>
      session(i, 20, 50)
    ); // 40 min
    const later = Array.from({ length: 7 }, (_, i) => session(30 + i, 16, 50)); // 32 min
    const result = assessBattery([...first, ...later], measured);
    expect(result.baselineMinutes).toBe(40);
    expect(result.healthPercent).toBe(80);
  });

  it("says how many sessions are still needed for a measured baseline", () => {
    const measured = normalizeBatteryConfig({ baseline: "measured" });
    const result = assessBattery(
      [session(1, 20, 50), session(2, 20, 50)],
      measured
    );
    expect(result.baselineMinutes).toBeNull();
    expect(result.healthPercent).toBeNull();
    expect(result.sessionsUntilBaseline).toBe(MEASURED_BASELINE_SESSIONS - 2);
  });
});

describe("batteryLogToCsv", () => {
  it("lists sessions with their raw registers, oldest first", () => {
    const csv = batteryLogToCsv([
      session(2, 20, 50, { registers: [32916, 8192, 9221] }),
      session(1, 10, 25),
      session(3, 5, 5, { batteryStart: undefined, batteryEnd: undefined }),
    ]).split("\n");
    expect(csv).toHaveLength(3);
    expect(csv[0].startsWith("start,odometer_min")).toBe(true);
    expect(csv[1]).toContain(",,,");
    expect(csv[2].endsWith("32916,8192,9221")).toBe(true);
  });
});
