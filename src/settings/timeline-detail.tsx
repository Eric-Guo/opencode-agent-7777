import {
  timelineCategories,
  timelinePreset,
  timelinePresets,
  type TimelineDetail,
  type TimelineCategory,
  type TimelinePlacement,
} from "@opencode/session-ui/timeline/detail"
import { Button } from "@opencode/ui/button"
import { Collapsible } from "@opencode/ui/collapsible"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { RadioGroup, RadioItem } from "@opencode/ui/radio"
import { Switch } from "@opencode/ui/switch"
import { Tooltip } from "@opencode/ui/tooltip"
import { createMemo, For, Show } from "solid-js"
import "./timeline-detail.css"
import { useLanguage } from "@/runtime/i18n/language"

type Change = (value: TimelineDetail | undefined) => void

export function TimelineDetailControl(props: { value: TimelineDetail | undefined; onChange: Change }) {
  const language = useLanguage()
  const dialog = useDialog()
  const title = () => language.t("settings.timeline.detail")
  const preset = createMemo(() => props.value && timelinePreset(props.value))
  const summary = () => {
    const current = preset()
    if (current) return language.t(`settings.timeline.description.${current.id}`)
    return language.t(props.value ? "settings.timeline.custom" : "settings.timeline.original")
  }
  const visible = new Map<TimelineCategory, Exclude<TimelinePlacement, "hidden">>()
  const select = (id: string) => {
    const next = timelinePresets.find((item) => item.id === id)
    if (!next) return
    visible.clear()
    props.onChange(next.value)
  }

  return (
    <Dialog fit size="tall">
      <DialogHeader>
        <DialogTitleGroup title={title()} />
      </DialogHeader>
      <div class="oc-agent-timeline-detail" data-scrollable>
        <RadioGroup hideLabel label={title()} value={preset()?.id ?? ""} onChange={select}>
          <For each={timelinePresets}>
            {(item) => (
              <RadioItem
                data-preset={item.id}
                value={item.id}
                label={language.t(`settings.timeline.preset.${item.id}`)}
              />
            )}
          </For>
        </RadioGroup>
        <p aria-live="polite">{summary()}</p>
        <Show when={props.value}>
          {(detail) => (
            <Collapsible variant="ghost" defaultOpen={!preset()}>
              <Collapsible.Trigger>
                {language.t("settings.timeline.advanced")}
                <Collapsible.Arrow />
              </Collapsible.Trigger>
              <Collapsible.Content>
                <div data-slot="timeline-detail-row" aria-hidden="true">
                  <span />
                  <span>{language.t("settings.timeline.group")}</span>
                  <span>{language.t("settings.timeline.collapse")}</span>
                </div>
                <For each={timelineCategories}>
                  {(category) => {
                    const activity = () => language.t(`settings.timeline.category.${category}`)
                    const placement = () => detail()[category].placement
                    const hidden = () => placement() === "hidden"
                    const place = (value: TimelinePlacement) =>
                      props.onChange({ ...detail(), [category]: { ...detail()[category], placement: value } })
                    const toggle = () => {
                      const current = placement()
                      if (current === "hidden") return place(visible.get(category) ?? "grouped")
                      visible.set(category, current)
                      place("hidden")
                    }
                    return (
                      <div data-slot="timeline-detail-row" role="group" aria-label={activity()}>
                        <div data-slot="timeline-detail-activity" data-hidden={hidden() || undefined}>
                          <Tooltip
                            value={language.t(
                              hidden() ? "settings.timeline.visibility.show" : "settings.timeline.visibility.hide",
                            )}
                          >
                            <IconButton
                              size="small"
                              data-action="timeline-detail-visibility"
                              data-category={category}
                              aria-pressed={!hidden()}
                              aria-label={language.t("settings.timeline.visibility.label", { activity: activity() })}
                              onClick={toggle}
                              icon={<Icon name={hidden() ? "outline-eye-slash" : "eye"} />}
                            />
                          </Tooltip>
                          {activity()}
                        </div>
                        <Show when={!hidden()}>
                          <Switch
                            data-category={category}
                            data-field="placement"
                            hideLabel
                            checked={placement() === "grouped"}
                            onChange={(checked) => place(checked ? "grouped" : "separate")}
                          >
                            {language.t("settings.timeline.grouped.label", { activity: activity() })}
                          </Switch>
                          {category === "shell" || category === "edit" || category === "thinking" ? (
                            <Switch
                              data-category={category}
                              data-field="details"
                              hideLabel
                              checked={detail()[category].details === "collapsed"}
                              onChange={(checked) =>
                                props.onChange({
                                  ...detail(),
                                  [category]: { ...detail()[category], details: checked ? "collapsed" : "expanded" },
                                })
                              }
                            >
                              {language.t("settings.timeline.collapsed.label", { activity: activity() })}
                            </Switch>
                          ) : null}
                        </Show>
                      </div>
                    )
                  }}
                </For>
              </Collapsible.Content>
            </Collapsible>
          )}
        </Show>
      </div>
      <DialogFooter>
        <Button variant="ghost" disabled={!props.value} onClick={() => props.onChange(undefined)}>
          {language.t("settings.timeline.restore")}
        </Button>
        <Button onClick={() => dialog.close()}>{language.t("settings.timeline.done")}</Button>
      </DialogFooter>
    </Dialog>
  )
}
