import { describe, expect, it } from "vitest";
import { DEFAULT_BATTERY_CONFIG } from "../devices/crafty/batteryHealth";
import { DEFAULT_RAMP_CONFIG } from "../devices/crafty/ramp";
import { createBackup, mergeSessions, parseBackup } from "./backup";
import type { Session } from "./sessionHistory";

const session = (id: string, startedAt: number): Session => ({
  id,
  device: "Crafty+",
  startedAt,
  durationSeconds: 300,
  maxTarget: 190,
  peakTemp: 189,
  heatUpSeconds: 60,
  pumpCycles: 0,
  samples: [[0, 180]],
});

describe("backup", () => {
  it("round-trips sessions and settings", () => {
    const backup = createBackup(
      [session("a", 1)],
      { ...DEFAULT_RAMP_CONFIG, startTemp: 175 },
      { ...DEFAULT_BATTERY_CONFIG, alertBelow: 80 }
    );
    const read = parseBackup(JSON.stringify(backup));
    expect(read?.sessions).toHaveLength(1);
    expect(read?.rampConfig.startTemp).toBe(175);
    expect(read?.batteryConfig.alertBelow).toBe(80);
  });

  it("rejects text that is not a backup", () => {
    expect(parseBackup("nope")).toBeNull();
    expect(parseBackup("[]")).toBeNull();
    expect(parseBackup('{"kind":"other","sessions":[]}')).toBeNull();
    expect(parseBackup('{"kind":"reactive-volcano-backup"}')).toBeNull();
  });

  it("drops broken sessions and cleans up odd settings", () => {
    const text = JSON.stringify({
      kind: "reactive-volcano-backup",
      sessions: [session("a", 1), { id: 3 }, null],
      rampConfig: { startTemp: 9999, maxTemp: "hot" },
    });
    const read = parseBackup(text);
    expect(read?.sessions.map((s) => s.id)).toEqual(["a"]);
    expect(read?.rampConfig.startTemp).toBeLessThanOrEqual(210);
    expect(read?.rampConfig.maxTemp).toBe(DEFAULT_RAMP_CONFIG.maxTemp);
  });

  it("merges without duplicates, newest first", () => {
    const result = mergeSessions(
      [session("b", 20), session("a", 10)],
      [session("a", 10), session("c", 30)]
    );
    expect(result.sessions.map((s) => s.id)).toEqual(["c", "b", "a"]);
    expect(result.added).toBe(1);
  });
});
