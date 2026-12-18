import { createMemo, For, Show } from "solid-js";
import {
  assessBattery,
  BatteryLimits,
  type BatteryPoint,
  batteryLogToCsv,
} from "../../devices/crafty/batteryHealth";
import {
  batteryConfig,
  resetBatteryConfig,
  updateBatteryConfig,
} from "../../devices/crafty/craftySettings";
import { m } from "../../paraglide/messages";
import { useHistory } from "../../provider/HistoryProvider";
import { downloadText, today } from "../../utils/download";
import { Download, RotateCcw } from "../icons";
import {
  InfoRow,
  SettingChoice,
  SettingSlider,
  SettingSwitch,
  SettingsSection,
} from "../Settings";
import { Button } from "../ui/button";

const W = 320;
const H = 90;
const PAD = 10;

/** Runtime per full charge for each usable session, by device usage hours */
const HealthChart = (props: { points: BatteryPoint[] }) => {
  const placed = () => {
    const withHours = props.points.filter((p) => p.odometerHours !== null);
    if (withHours.length === 0) return [];
    const xs = withHours.map((p) => p.odometerHours as number);
    const ys = withHours.map((p) => p.fullChargeMinutes);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    const [y0, y1] = [Math.min(...ys, 0), Math.max(...ys) * 1.1 || 1];
    return withHours.map((p) => ({
      x:
        PAD +
        (x1 === x0 ? 0.5 : ((p.odometerHours as number) - x0) / (x1 - x0)) *
          (W - 2 * PAD),
      y: H - PAD - ((p.fullChargeMinutes - y0) / (y1 - y0)) * (H - 2 * PAD),
      p,
    }));
  };
  return (
    <div class="flex flex-col gap-2 px-4 py-3.5">
      <span class="font-medium text-sm">{m.battery_chartTitle()}</span>
      <Show
        when={placed().length > 0}
        fallback={
          <span class="text-muted-foreground text-xs">
            {m.battery_chartEmpty()}
          </span>
        }
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          class="h-24 w-full text-primary"
          role="img"
          aria-label={m.battery_chartTitle()}
        >
          <For each={placed()}>
            {(dot) => (
              <circle cx={dot.x} cy={dot.y} r="3" fill="currentColor">
                <title>
                  {`${m.battery_hours({ hours: Math.round(dot.p.odometerHours as number) })}: ${m.battery_minutes({ minutes: Math.round(dot.p.fullChargeMinutes) })}`}
                </title>
              </circle>
            )}
          </For>
        </svg>
      </Show>
    </div>
  );
};

/** Battery health estimate, its settings and the raw log export */
export const BatterySettingsSection = () => {
  const history = useHistory();
  const health = createMemo(() =>
    assessBattery(history.sessions(), batteryConfig())
  );

  return (
    <SettingsSection title={m.settings_sectionBattery()}>
      <Show
        when={health().usableSessions > 0}
        fallback={
          <p class="px-4 py-3.5 text-muted-foreground text-xs">
            {m.battery_noData({ drop: batteryConfig().minDrop })}
          </p>
        }
      >
        <InfoRow label={m.battery_estimate()}>
          {m.battery_minutes({
            minutes: Math.round(health().fullChargeMinutes ?? 0),
          })}
        </InfoRow>
        <InfoRow label={m.battery_baseline()}>
          <Show
            when={health().baselineMinutes !== null}
            fallback={m.battery_needMore({
              count: health().sessionsUntilBaseline,
            })}
          >
            {m.battery_minutes({
              minutes: Math.round(health().baselineMinutes ?? 0),
            })}
          </Show>
        </InfoRow>
        <Show when={health().healthPercent !== null}>
          <InfoRow label={m.battery_health()}>
            {m.battery_percent({
              percent: Math.round(health().healthPercent ?? 0),
            })}
          </InfoRow>
        </Show>
        <InfoRow label={m.battery_sessionsUsed()}>
          {health().usableSessions}
        </InfoRow>
      </Show>
      <HealthChart points={health().points} />
      <SettingSwitch
        label={m.battery_log()}
        description={m.battery_logHint()}
        checked={batteryConfig().enabled}
        onChange={(enabled) => updateBatteryConfig({ enabled })}
      />
      <SettingSwitch
        label={m.battery_registers()}
        description={m.battery_registersHint()}
        checked={batteryConfig().logRegisters}
        disabled={!batteryConfig().enabled}
        onChange={(logRegisters) => updateBatteryConfig({ logRegisters })}
      />
      <SettingChoice
        label={m.battery_baselineMode()}
        description={m.battery_baselineModeHint()}
        value={batteryConfig().baseline}
        options={[
          { value: "spec", label: m.battery_baselineSpec() },
          { value: "measured", label: m.battery_baselineMeasured() },
        ]}
        onChange={(baseline) => updateBatteryConfig({ baseline })}
      />
      <Show when={batteryConfig().baseline === "spec"}>
        <SettingSlider
          label={m.battery_specMinutes()}
          description={m.battery_specMinutesHint()}
          valueLabel={m.battery_minutes({
            minutes: batteryConfig().specMinutes,
          })}
          value={batteryConfig().specMinutes}
          {...BatteryLimits.specMinutes}
          onChange={(specMinutes) => updateBatteryConfig({ specMinutes })}
        />
      </Show>
      <SettingSlider
        label={m.battery_alertBelow()}
        description={m.battery_alertBelowHint()}
        valueLabel={m.battery_percent({ percent: batteryConfig().alertBelow })}
        value={batteryConfig().alertBelow}
        {...BatteryLimits.alertBelow}
        onChange={(alertBelow) => updateBatteryConfig({ alertBelow })}
      />
      <SettingSlider
        label={m.battery_window()}
        description={m.battery_windowHint()}
        valueLabel={`${batteryConfig().window}`}
        value={batteryConfig().window}
        {...BatteryLimits.window}
        onChange={(window) => updateBatteryConfig({ window })}
      />
      <SettingSlider
        label={m.battery_minDrop()}
        description={m.battery_minDropHint()}
        valueLabel={m.battery_percent({ percent: batteryConfig().minDrop })}
        value={batteryConfig().minDrop}
        {...BatteryLimits.minDrop}
        onChange={(minDrop) => updateBatteryConfig({ minDrop })}
      />
      <div class="flex flex-wrap gap-2 px-4 py-3.5">
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            downloadText(
              `battery_${today()}.csv`,
              batteryLogToCsv(history.sessions())
            )
          }
        >
          <Download />
          {m.battery_export()}
        </Button>
        <Button variant="outline" size="sm" onClick={resetBatteryConfig}>
          <RotateCcw />
          {m.battery_reset()}
        </Button>
      </div>
    </SettingsSection>
  );
};
