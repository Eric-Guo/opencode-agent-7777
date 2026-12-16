import type { TimelineDetail } from "@opencode/session-ui/timeline/detail"
import type { ParentProps } from "solid-js"
import { createStore, produce, unwrap } from "solid-js/store"
import type { ComposerDelivery } from "@/composer/adapter"
import {
  readFollowUpBehavior,
  readTimelineDetail,
  timelinePreferences,
  writeFollowUpBehavior,
  writeTimelineDetail,
} from "@/runtime/persistence/settings-storage-compact"
import { SettingsContextProvider } from "./context"

export { useSettings } from "./context"

export type FollowUpBehavior = ComposerDelivery

export function createSettings() {
  const [store, setStore] = createStore({
    followUpBehavior: readFollowUpBehavior(),
    timelineDetail: readTimelineDetail(),
    showReasoningSummaries: timelinePreferences.showReasoningSummaries.read(),
    showTurnDiffs: timelinePreferences.showTurnDiffs.read(),
    wrapCodeBlocks: timelinePreferences.wrapCodeBlocks.read(),
    shellToolPartsExpanded: timelinePreferences.shellToolPartsExpanded.read(),
    editToolPartsExpanded: timelinePreferences.editToolPartsExpanded.read(),
  })
  const setTimelinePreference = (key: keyof typeof timelinePreferences) => (value: boolean) => {
    setStore(key, value)
    timelinePreferences[key].write(value)
  }
  // Replace the whole snapshot so the renderer sees a new value and shared presets stay untouched.
  const setTimelineDetail = (value: TimelineDetail | undefined) => {
    const next = value && structuredClone(unwrap(value))
    setStore(
      produce((state) => {
        state.timelineDetail = next
      }),
    )
    writeTimelineDetail(next)
  }

  function toolExpansion(category: "shell" | "edit") {
    const key = `${category}ToolPartsExpanded` as const
    return {
      expanded() {
        const tool = store.timelineDetail?.[category]
        return tool ? tool.placement !== "hidden" && tool.details === "expanded" : store[key]
      },
      setExpanded(value: boolean) {
        const detail = store.timelineDetail
        if (!detail) return setTimelinePreference(key)(value)
        const placement = detail[category].placement
        setTimelineDetail({
          ...detail,
          [category]: {
            placement: value && placement === "hidden" ? "separate" : placement,
            details: value ? "expanded" : "collapsed",
          },
        })
      },
    }
  }

  const shell = toolExpansion("shell")
  const edit = toolExpansion("edit")
  return {
    general: {
      timelineDetail: () => store.timelineDetail,
      setTimelineDetail,
      showReasoningSummaries: () =>
        store.timelineDetail ? store.timelineDetail.thinking.placement !== "hidden" : store.showReasoningSummaries,
      setShowReasoningSummaries(value: boolean) {
        const detail = store.timelineDetail
        if (!detail) return setTimelinePreference("showReasoningSummaries")(value)
        setTimelineDetail({
          ...detail,
          thinking: value
            ? { placement: "separate", details: "expanded" }
            : { ...detail.thinking, placement: "hidden" },
        })
      },
      showTurnDiffs: () => store.showTurnDiffs,
      setShowTurnDiffs: setTimelinePreference("showTurnDiffs"),
      wrapCodeBlocks: () => store.wrapCodeBlocks,
      setWrapCodeBlocks: setTimelinePreference("wrapCodeBlocks"),
      shellToolPartsExpanded: shell.expanded,
      setShellToolPartsExpanded: shell.setExpanded,
      editToolPartsExpanded: edit.expanded,
      setEditToolPartsExpanded: edit.setExpanded,
      followUpBehavior: () => store.followUpBehavior,
      setFollowUpBehavior(value: FollowUpBehavior) {
        setStore("followUpBehavior", value)
        writeFollowUpBehavior(value)
      },
    },
  }
}

export function SettingsProvider(props: ParentProps) {
  const settings = createSettings()
  return <SettingsContextProvider value={settings}>{props.children}</SettingsContextProvider>
}
