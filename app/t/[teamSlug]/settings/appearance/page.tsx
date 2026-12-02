import { AppearanceSettings } from "@/components/appearance-settings";
import { SettingsHeader, SettingsPage } from "@/components/settings-page";

export default function AppearanceSettingsPage() {
  return (
    <SettingsPage width="sm">
      <SettingsHeader
        description="Make Verk look the way you like. These settings are personal and only change how you see the app."
        title="Appearance"
      />
      <AppearanceSettings />
    </SettingsPage>
  );
}
