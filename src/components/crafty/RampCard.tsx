import { Match, Show, Switch } from "solid-js";
import { rampConfig } from "../../devices/crafty/craftySettings";
import { cn } from "../../lib/utils";
import { m } from "../../paraglide/messages";
import { useCrafty } from "../../provider/CraftyProvider";
import { buildRoute } from "../../routes";
import { Activity, TriangleAlert } from "../icons";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Card } from "../ui/card";

const round = (value: number) => Math.round(value * 10) / 10;

/** Starts, stops and shows ramp mode on the Control page */
export const RampCard = () => {
  const { state, actions, ramp, isOldFirmware } = useCrafty();
  const snapshot = () => ramp.snapshot();
  const active = () =>
    snapshot().phase === "heating" || snapshot().phase === "running";

  const status = () => {
    switch (snapshot().phase) {
      case "heating":
        return m.ramp_statusHeating({
          temperature: `${round(snapshot().target)}°`,
        });
      case "running":
        return m.ramp_statusRunning();
      case "paused":
        return m.ramp_statusPaused();
      default:
        return m.ramp_statusOff();
    }
  };

  return (
    <Card class="flex flex-col gap-3 p-4">
      <div class="flex items-center gap-3">
        <Activity class="size-[18px] text-muted-foreground" />
        <div class="flex flex-1 flex-col gap-0.5">
          <span class="font-medium text-sm">{m.ramp_title()}</span>
          <span class="text-muted-foreground text-xs">
            {m.ramp_summary({
              start: `${rampConfig().startTemp}°`,
              max: `${rampConfig().maxTemp}°`,
            })}
          </span>
        </div>
        <span
          class={cn(
            "rounded-md bg-muted px-2 py-0.5 text-xs",
            active() && "bg-primary-soft text-foreground"
          )}
        >
          {status()}
        </span>
      </div>

      <Show
        when={!isOldFirmware}
        fallback={
          <Alert class="rounded-card">
            <TriangleAlert />
            <AlertDescription class="text-xs">
              {m.ramp_unavailable()}
            </AlertDescription>
          </Alert>
        }
      >
        <Show
          when={snapshot().phase !== "off"}
          fallback={
            <Button
              variant="soft"
              disabled={!state.loaded}
              onClick={() => actions.startRamp()}
            >
              {m.ramp_start()}
            </Button>
          }
        >
          <div class="grid grid-cols-3 gap-2 text-center">
            <div class="flex flex-col gap-0.5">
              <span class="text-muted-foreground text-xs">
                {m.ramp_targetNow()}
              </span>
              <span class="font-mono text-sm tabular-nums">
                {round(snapshot().target)}°
              </span>
            </div>
            <div class="flex flex-col gap-0.5">
              <span class="text-muted-foreground text-xs">
                {m.ramp_draws()}
              </span>
              <span class="font-mono text-sm tabular-nums">
                {snapshot().draws}
              </span>
            </div>
            <div class="flex flex-col gap-0.5">
              <span class="text-muted-foreground text-xs">
                {m.ramp_lastDraw()}
              </span>
              <span class="font-mono text-sm tabular-nums">
                <Show when={snapshot().lastDraw} fallback={m.ramp_noDrawYet()}>
                  {(draw) =>
                    m.ramp_lastDrawValue({
                      depth: round(draw().depth),
                      step: round(draw().step),
                    })
                  }
                </Show>
              </span>
            </div>
          </div>
          <Show when={snapshot().current !== null && snapshot().peak !== null}>
            <span class="text-center text-muted-foreground text-xs">
              {m.ramp_tuning({
                current: `${round(snapshot().current as number)}°`,
                peak: `${round(snapshot().peak as number)}°`,
              })}
            </span>
          </Show>
          <Switch>
            <Match when={snapshot().phase === "paused"}>
              <span class="text-muted-foreground text-xs">
                {m.ramp_reasonManual()}
              </span>
            </Match>
          </Switch>
          <Show when={active()}>
            <span class="text-muted-foreground text-xs">
              {m.ramp_keepOpen()}
            </span>
          </Show>
          <Button variant="outline" onClick={() => actions.stopRamp()}>
            {m.ramp_stop()}
          </Button>
        </Show>
        <Show
          when={snapshot().phase === "off" && snapshot().reason === "heaterOff"}
        >
          <span class="text-muted-foreground text-xs">
            {m.ramp_reasonHeaterOff()}
          </span>
        </Show>
        <a
          href={buildRoute.craftySettings()}
          class="self-start text-primary text-xs underline-offset-4 hover:underline"
        >
          {m.ramp_openSettings()}
        </a>
      </Show>
    </Card>
  );
};
