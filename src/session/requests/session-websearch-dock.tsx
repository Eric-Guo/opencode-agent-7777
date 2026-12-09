import { createMemo, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { DockShell, DockTray } from "@opencode/ui/dock-surface"
import { Select } from "@opencode/ui/select"
import "./session-websearch-dock.css"
import { useLanguage } from "@/runtime/i18n/language"
import { SettingsRow } from "@/settings/row"
import type { WebSearchRequestModel } from "./websearch"
import { selectWebSearchDockView } from "./websearch-machine"

export function SessionWebSearchDock(props: { model: WebSearchRequestModel }) {
  const language = useLanguage()
  const view = createMemo(() => props.model.view())
  const options = createMemo(() => [
    ...(view().specific ? [] : [{ value: "random", label: language.t("session.websearch.any") }]),
    ...view().options,
  ])
  const current = createMemo(() => options().find((option) => option.value === view().selected))
  const dock = createMemo(() => selectWebSearchDockView(view(), props.model.connected(), !!current()))
  const status = () => {
    const key = dock().status
    return key && language.t(key)
  }
  const submit = (selection: string | false) => {
    if (dock().busy) return
    void props.model.submit(selection)
  }

  return (
    <section
      data-component="session-websearch-dock"
      aria-label={language.t("session.websearch.title")}
      aria-busy={view().sending}
    >
      <DockShell class="websearch-body">
        <div class="websearch-setting">
          <SettingsRow
            title={language.t("session.websearch.title")}
            description={language.t("session.websearch.description")}
          >
            <Select
              aria-label={language.t("session.websearch.provider")}
              options={options()}
              current={current()}
              value={(option) => option.value}
              label={(option) => option.label}
              onSelect={(option) => option && props.model.select(option.value)}
              disabled={dock().selectDisabled}
              placeholder={language.t("session.websearch.provider")}
              contentClass="websearch-provider-menu"
            />
          </SettingsRow>
        </div>
      </DockShell>
      <DockTray attach="top" class="websearch-footer">
        <div class="websearch-status" aria-live="polite">
          <span>{status()}</span>
          <Show when={dock().showRetry}>
            <Button variant="ghost" size="small" onClick={props.model.retry} disabled={dock().busy}>
              {language.t("session.websearch.retry")}
            </Button>
          </Show>
        </div>
        <div class="websearch-actions">
          <Show when={dock().showDisable}>
            <Button variant="ghost" size="small" onClick={() => submit(false)} disabled={dock().busy}>
              {language.t("session.websearch.disable")}
            </Button>
          </Show>
          <Button
            variant="submit"
            size="small"
            onClick={() => {
              const selected = view().selected
              if (selected) submit(selected)
            }}
            disabled={dock().enableDisabled}
          >
            {language.t("session.websearch.enable")}
          </Button>
        </div>
      </DockTray>
    </section>
  )
}
