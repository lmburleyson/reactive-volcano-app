import { createMemo, Show } from "solid-js";
import { assessBattery } from "../../devices/crafty/batteryHealth";
import { batteryConfig } from "../../devices/crafty/craftySettings";
import { m } from "../../paraglide/messages";
import { useHistory } from "../../provider/HistoryProvider";
import { TriangleAlert } from "../icons";
import { Alert, AlertDescription } from "../ui/alert";

/** Warns on the Control page when the estimated battery health is low */
export const BatteryAlert = () => {
  const history = useHistory();
  const health = createMemo(() =>
    assessBattery(history.sessions(), batteryConfig())
  );
  return (
    <Show when={batteryConfig().enabled && health().alert}>
      <Alert variant="accent">
        <TriangleAlert />
        <AlertDescription>
          {m.battery_alert({
            percent: Math.round(health().healthPercent ?? 0),
            threshold: batteryConfig().alertBelow,
          })}
        </AlertDescription>
      </Alert>
    </Show>
  );
};
