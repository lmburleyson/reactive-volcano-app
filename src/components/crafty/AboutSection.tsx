import { m } from "../../paraglide/messages";
import { ExternalLink } from "../icons";
import { SettingsSection } from "../Settings";

const SOURCE_URL = "https://github.com/lmburleyson/reactive-volcano-app";

/** Credits the upstream app and links the source, as the AGPL asks */
export const AboutSection = () => (
  <SettingsSection title={m.settings_sectionAbout()}>
    <div class="flex flex-col gap-3 px-4 py-3.5">
      <p class="text-muted-foreground text-xs">{m.about_modified()}</p>
      <a
        href={SOURCE_URL}
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex items-center gap-1.5 self-start text-primary text-sm underline-offset-4 hover:underline"
      >
        {m.about_source()}
        <ExternalLink class="size-3.5" />
      </a>
    </div>
  </SettingsSection>
);
