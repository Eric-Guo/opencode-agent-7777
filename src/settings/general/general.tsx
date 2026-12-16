import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Icon } from "@opencode/ui/icon"
import { Switch } from "@opencode/ui/switch"
import { For, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { usesMacShortcuts } from "@/runtime/platform/keyboard"
import { SettingsList } from "../list"
import { useSettings } from "../model"
import { SettingsPanelHeader, SettingsSection } from "../section"
import { SettingsRow } from "../row"
import { TimelineDetailControl } from "../timeline-detail"

export function SettingsGeneral(props: { children?: JSX.Element }) {
  const language = useLanguage()
  const settings = useSettings().general
  const dialog = useDialog()
  const openTimelineDetail = () =>
    dialog.show(() => <TimelineDetailControl value={settings.timelineDetail()} onChange={settings.setTimelineDetail} />)
  const timelines = [
    {
      label: "settings.timeline.row.turnDiffs.title",
      value: settings.showTurnDiffs,
      change: settings.setShowTurnDiffs,
    },
    {
      label: "settings.timeline.row.wrapCodeBlocks.title",
      value: settings.wrapCodeBlocks,
      change: settings.setWrapCodeBlocks,
    },
    {
      label: "settings.general.row.shellToolPartsExpanded.title",
      value: settings.shellToolPartsExpanded,
      change: settings.setShellToolPartsExpanded,
    },
    {
      label: "settings.general.row.editToolPartsExpanded.title",
      value: settings.editToolPartsExpanded,
      change: settings.setEditToolPartsExpanded,
    },
  ] as const
  return (
    <section>
      <SettingsPanelHeader title={language.t("settings.general.title")} />
      <SettingsList variant="catalog">
        <SettingsRow
          icon={<Icon name="sliders" />}
          title={language.t("settings.general.row.followUpBehavior.title")}
          description={language.t("settings.general.row.followUpBehavior.description", {
            keybind: usesMacShortcuts() ? "⌘↵" : "Ctrl+Enter",
          })}
        >
          <select
            aria-label={language.t("settings.general.row.followUpBehavior.title")}
            value={settings.followUpBehavior()}
            onChange={(event) => {
              const value = event.currentTarget.value
              if (value === "queue" || value === "steer") settings.setFollowUpBehavior(value)
            }}
          >
            <option value="queue">{language.t("ui.promptInput.queue")}</option>
            <option value="steer">{language.t("ui.promptInput.steer")}</option>
          </select>
        </SettingsRow>
      </SettingsList>
      <SettingsSection
        title={language.t("settings.timeline.title")}
        actions={
          <Button variant="outline" size="small" aria-haspopup="dialog" onClick={openTimelineDetail}>
            {language.t("settings.timeline.detail")}
          </Button>
        }
      >
        <For each={timelines}>
          {(item) => (
            <SettingsRow title={language.t(item.label)}>
              <Switch checked={item.value()} onChange={item.change} hideLabel>
                {language.t(item.label)}
              </Switch>
            </SettingsRow>
          )}
        </For>
      </SettingsSection>
      {props.children}
    </section>
  )
}
