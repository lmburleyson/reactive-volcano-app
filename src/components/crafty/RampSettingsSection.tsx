import {
  QUICK_STEP_LIMITS,
  quickStep,
  rampConfig,
  resetRampConfig,
  setQuickStep,
  updateRampConfig,
} from "../../devices/crafty/craftySettings";
import { RampLimits } from "../../devices/crafty/ramp";
import { m } from "../../paraglide/messages";
import { RotateCcw } from "../icons";
import {
  SettingChoice,
  SettingSlider,
  SettingSwitch,
  SettingsSection,
} from "../Settings";
import { Button } from "../ui/button";

/** Every ramp mode parameter, each with a plain description */
export const RampSettingsSection = () => (
  <SettingsSection title={m.settings_sectionRamp()}>
    <SettingSlider
      label={m.ramp_startTemp()}
      description={m.ramp_startTempHint()}
      valueLabel={`${rampConfig().startTemp} °C`}
      value={rampConfig().startTemp}
      {...RampLimits.startTemp}
      onChange={(startTemp) => updateRampConfig({ startTemp })}
    />
    <SettingSlider
      label={m.ramp_maxTemp()}
      description={m.ramp_maxTempHint()}
      valueLabel={`${rampConfig().maxTemp} °C`}
      value={rampConfig().maxTemp}
      {...RampLimits.maxTemp}
      onChange={(maxTemp) => updateRampConfig({ maxTemp })}
    />
    <SettingSlider
      label={m.ramp_step()}
      description={m.ramp_stepHint()}
      valueLabel={`+${rampConfig().stepPerDraw} °C`}
      value={rampConfig().stepPerDraw}
      {...RampLimits.stepPerDraw}
      onChange={(stepPerDraw) => updateRampConfig({ stepPerDraw })}
    />
    <SettingSwitch
      label={m.ramp_scale()}
      description={m.ramp_scaleHint()}
      checked={rampConfig().scaleByStrength}
      onChange={(scaleByStrength) => updateRampConfig({ scaleByStrength })}
    />
    <SettingSlider
      label={m.ramp_dip()}
      description={m.ramp_dipHint()}
      valueLabel={`${rampConfig().drawDip} °C`}
      value={rampConfig().drawDip}
      {...RampLimits.drawDip}
      onChange={(drawDip) => updateRampConfig({ drawDip })}
    />
    <SettingSlider
      label={m.ramp_strong()}
      description={m.ramp_strongHint()}
      valueLabel={`${rampConfig().strongDraw} °C`}
      value={rampConfig().strongDraw}
      {...RampLimits.strongDraw}
      onChange={(strongDraw) => updateRampConfig({ strongDraw })}
    />
    <SettingSlider
      label={m.ramp_timeRamp()}
      description={m.ramp_timeRampHint()}
      valueLabel={`${rampConfig().timeRamp} °C/min`}
      value={rampConfig().timeRamp}
      {...RampLimits.timeRamp}
      onChange={(timeRamp) => updateRampConfig({ timeRamp })}
    />
    <SettingChoice
      label={m.ramp_idle()}
      description={m.ramp_idleHint()}
      value={rampConfig().idleAction}
      options={[
        { value: "hold", label: m.ramp_idleHold() },
        { value: "cool", label: m.ramp_idleCool() },
      ]}
      onChange={(idleAction) => updateRampConfig({ idleAction })}
    />
    <SettingSlider
      label={m.ramp_idleSeconds()}
      description={m.ramp_idleSecondsHint()}
      valueLabel={`${rampConfig().idleSeconds} s`}
      value={rampConfig().idleSeconds}
      {...RampLimits.idleSeconds}
      onChange={(idleSeconds) => updateRampConfig({ idleSeconds })}
    />
    <SettingSwitch
      label={m.ramp_autoHeater()}
      description={m.ramp_autoHeaterHint()}
      checked={rampConfig().autoHeater}
      onChange={(autoHeater) => updateRampConfig({ autoHeater })}
    />
    <div class="px-4 py-3.5">
      <Button variant="outline" size="sm" onClick={resetRampConfig}>
        <RotateCcw />
        {m.ramp_reset()}
      </Button>
    </div>
  </SettingsSection>
);

/** Size of the quick −/+ buttons on the Control page */
export const QuickStepSection = () => (
  <SettingsSection title={m.settings_sectionQuickStep()}>
    <SettingSlider
      label={m.quickStep_label()}
      description={m.quickStep_hint()}
      valueLabel={`${quickStep()} °C`}
      value={quickStep()}
      {...QUICK_STEP_LIMITS}
      onChange={setQuickStep}
    />
  </SettingsSection>
);
