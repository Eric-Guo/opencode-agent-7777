import { afterEach, beforeEach, expect, test } from "bun:test"
import { timelinePreset, timelinePresets } from "@opencode/session-ui/timeline/detail"
import { SHOW_REASONING_SUMMARIES_KEY } from "@/constants/session"
import { FOLLOW_UP_BEHAVIOR_KEY } from "@/runtime/persistence/settings-storage-compact"
import { createSettings } from "./model"

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
const saved = new Map<string, string>()

beforeEach(() => {
  saved.clear()
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      removeItem: (key: string) => saved.delete(key),
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    },
  })
})
afterEach(() => {
  if (original) Object.defineProperty(globalThis, "localStorage", original)
  else delete (globalThis as { localStorage?: typeof globalThis.localStorage }).localStorage
})

test.each([undefined, "invalid", "null", "steer"])("uses Steer for an absent or invalid preference: %s", (value) => {
  if (value) saved.set(FOLLOW_UP_BEHAVIOR_KEY, value)
  expect(createSettings().general.followUpBehavior()).toBe("steer")
})

test("updates the current setting and restores it on reload", () => {
  const settings = createSettings()
  settings.general.setFollowUpBehavior("queue")
  expect(settings.general.followUpBehavior()).toBe("queue")
  expect(createSettings().general.followUpBehavior()).toBe("queue")
  settings.general.setFollowUpBehavior("steer")
  expect(createSettings().general.followUpBehavior()).toBe("steer")
})

test.each([undefined, "invalid", "false", "true"])("restores the existing reasoning preference: %s", (value) => {
  if (value) saved.set(SHOW_REASONING_SUMMARIES_KEY, value)
  expect(createSettings().general.showReasoningSummaries()).toBe(value !== "false")
})

test("persists reasoning without resetting follow-up behavior or other settings instances", () => {
  saved.set(SHOW_REASONING_SUMMARIES_KEY, "false")
  const settings = createSettings()
  const other = createSettings()
  settings.general.setFollowUpBehavior("queue")
  settings.general.setShowReasoningSummaries(true)
  expect(settings.general.showReasoningSummaries()).toBe(true)
  expect(saved.get(SHOW_REASONING_SUMMARIES_KEY)).toBe("true")
  expect(createSettings().general.showReasoningSummaries()).toBe(true)
  expect(createSettings().general.followUpBehavior()).toBe("queue")
  expect(other.general.showReasoningSummaries()).toBe(false)
  expect(other.general.followUpBehavior()).toBe("steer")

  settings.general.setShowReasoningSummaries(false)
  expect(saved.get(SHOW_REASONING_SUMMARIES_KEY)).toBe("false")
  expect(createSettings().general.showReasoningSummaries()).toBe(false)
  expect(settings.general.followUpBehavior()).toBe("queue")
})

test("keeps the preference usable when storage reads and writes fail", () => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem() {
        throw new Error("denied")
      },
      setItem() {
        throw new Error("quota")
      },
    },
  })
  const settings = createSettings()
  expect(settings.general.showReasoningSummaries()).toBe(true)
  expect(() => settings.general.setFollowUpBehavior("queue")).not.toThrow()
  expect(settings.general.followUpBehavior()).toBe("queue")
  expect(() => settings.general.setShowReasoningSummaries(false)).not.toThrow()
  expect(settings.general.showReasoningSummaries()).toBe(false)
  settings.general.setTimelineDetail(timelinePresets[0].value)
  expect(settings.general.showReasoningSummaries()).toBe(true)
  settings.general.setTimelineDetail(undefined)
  expect(settings.general.showReasoningSummaries()).toBe(false)
})

test("invalid tool expansion settings fall back independently", () => {
  saved.set("opencode.7777.shellToolPartsExpanded", "yes")
  saved.set("opencode.7777.editToolPartsExpanded", "true")
  const settings = createSettings().general
  expect(settings.shellToolPartsExpanded()).toBe(false)
  expect(settings.editToolPartsExpanded()).toBe(true)
})

test.each([...timelinePresets])("round-trips the $id preset without sharing nested values", ({ id, value }) => {
  const general = createSettings().general
  expect(general.timelineDetail()).toBeUndefined()
  general.setTimelineDetail(value)
  const restored = createSettings().general.timelineDetail()!
  expect(timelinePreset(restored)?.id).toBe(id)
  expect(restored).toEqual(value)
  expect(restored.shell).not.toBe(general.timelineDetail()!.shell)
  expect(general.timelineDetail()!.shell).not.toBe(value.shell)
})

test("advanced controls replace snapshots and preserve the original compact preferences", () => {
  const general = createSettings().general
  general.setShowReasoningSummaries(true)
  general.setEditToolPartsExpanded(true)
  general.setTimelineDetail(timelinePresets[4].value)
  const previous = general.timelineDetail()!
  const other = createSettings().general
  expect(general.showReasoningSummaries()).toBe(false)
  expect(general.editToolPartsExpanded()).toBe(false)
  general.setShellToolPartsExpanded(true)
  general.setShowReasoningSummaries(true)
  general.setEditToolPartsExpanded(true)
  general.setEditToolPartsExpanded(false)
  expect(general.timelineDetail()).not.toBe(previous)
  expect(previous.shell).toEqual({ placement: "hidden", details: "collapsed" })
  expect(other.timelineDetail()!.thinking).toEqual({ placement: "hidden", details: "collapsed" })
  expect(timelinePresets[4].value.edit).toEqual({ placement: "hidden", details: "collapsed" })

  const restored = createSettings().general
  const detail = restored.timelineDetail()!
  expect(timelinePreset(detail)).toBeUndefined()
  expect(detail.shell).toEqual({ placement: "separate", details: "expanded" })
  expect(detail.thinking).toEqual({ placement: "separate", details: "expanded" })
  expect(detail.edit).toEqual({ placement: "separate", details: "collapsed" })
  restored.setShowReasoningSummaries(false)
  restored.setTimelineDetail(undefined)
  expect(restored.showReasoningSummaries()).toBe(true)
  expect(restored.shellToolPartsExpanded()).toBe(false)
  expect(restored.editToolPartsExpanded()).toBe(true)
  expect(createSettings().general.timelineDetail()).toBeUndefined()
})

test("quick controls respect grouped activities and visible collapsed thoughts", () => {
  const general = createSettings().general
  general.setTimelineDetail(timelinePresets[2].value)
  expect(general.showReasoningSummaries()).toBe(true)
  general.setShellToolPartsExpanded(true)
  expect(general.timelineDetail()!.shell).toEqual({ placement: "grouped", details: "expanded" })
  general.setShowReasoningSummaries(false)
  expect(general.timelineDetail()!.thinking.placement).toBe("hidden")
})

test.each([
  "invalid",
  "null",
  "{}",
  JSON.stringify({ ...timelinePresets[0].value, shell: { placement: "grouped" } }),
  JSON.stringify({ ...timelinePresets[0].value, thinking: { placement: "grouped", details: true } }),
  JSON.stringify({ ...timelinePresets[0].value, commentary: { placement: "unknown" } }),
])("ignores malformed timeline detail and uses existing preferences", (raw) => {
  saved.set("opencode.7777.timelineDetail", raw)
  saved.set("opencode.7777.shellToolPartsExpanded", "true")
  const general = createSettings().general
  expect(general.timelineDetail()).toBeUndefined()
  expect(general.shellToolPartsExpanded()).toBe(true)
})
