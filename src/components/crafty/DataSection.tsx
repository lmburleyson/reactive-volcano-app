import {
  currentBatteryConfig,
  currentRampConfig,
  updateBatteryConfig,
  updateRampConfig,
} from "../../devices/crafty/craftySettings";
import { m } from "../../paraglide/messages";
import { useHistory } from "../../provider/HistoryProvider";
import { useToast } from "../../provider/ToastProvider";
import { createBackup, parseBackup } from "../../utils/backup";
import { downloadText, today } from "../../utils/download";
import { Download, Upload } from "../icons";
import { SettingsSection } from "../Settings";
import { Button } from "../ui/button";

/** Backup of the session history and the ramp and battery settings */
export const DataSection = () => {
  const history = useHistory();
  const showToast = useToast();
  let input: HTMLInputElement | undefined;

  const exportBackup = () =>
    downloadText(
      `volcano-backup_${today()}.json`,
      JSON.stringify(
        createBackup(
          history.sessions(),
          currentRampConfig(),
          currentBatteryConfig()
        ),
        null,
        2
      ),
      "application/json"
    );

  const importBackup = async (file: File | undefined) => {
    if (!file) return;
    const backup = parseBackup(await file.text());
    if (!backup) {
      showToast({ message: m.data_importFailed() });
      return;
    }
    const added = history.merge(backup.sessions);
    updateRampConfig(backup.rampConfig);
    updateBatteryConfig(backup.batteryConfig);
    showToast({ message: m.data_importDone({ count: added }) });
  };

  return (
    <SettingsSection title={m.settings_sectionData()}>
      <div class="flex flex-col gap-3 px-4 py-3.5">
        <p class="text-muted-foreground text-xs">{m.data_exportHint()}</p>
        <Button
          variant="outline"
          size="sm"
          class="self-start"
          onClick={exportBackup}
        >
          <Download />
          {m.data_export()}
        </Button>
        <p class="text-muted-foreground text-xs">{m.data_importHint()}</p>
        <Button
          variant="outline"
          size="sm"
          class="self-start"
          onClick={() => input?.click()}
        >
          <Upload />
          {m.data_import()}
        </Button>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          class="hidden"
          onChange={(event) => {
            importBackup(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }}
        />
      </div>
    </SettingsSection>
  );
};
