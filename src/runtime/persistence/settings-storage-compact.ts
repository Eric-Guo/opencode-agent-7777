import { timelineCategories, type TimelineDetail } from "@opencode/session-ui/timeline/detail"
import { SHOW_REASONING_SUMMARIES_KEY } from "@/constants/session"
import type { ComposerDelivery } from "@/composer/adapter"
import { storageGet, storageRemove, storageSet } from "./storage"

// Local preferences for the embedded app's smaller settings surface.
export const FOLLOW_UP_BEHAVIOR_KEY = "opencode.7777.followUpBehavior"
export const FILE_TREE_WIDTH_KEY = "opencode.plm-meeting.fileTreeWidth"

export function readFileTreeWidth() {
  const width = Number(storageGet(FILE_TREE_WIDTH_KEY))
  return Number.isFinite(width) && width >= 150 && width <= 480 ? width : 240
}

export function writeFileTreeWidth(width: number) {
  storageSet(FILE_TREE_WIDTH_KEY, String(width))
}

function booleanPreference(key: string, defaultValue: boolean) {
  return {
    read() {
      const value = storageGet(key)
      if (value === "true") return true
      if (value === "false") return false
      return defaultValue
    },
    write: (value: boolean) => storageSet(key, String(value)),
  }
}

export const timelinePreferences = {
  showReasoningSummaries: booleanPreference(SHOW_REASONING_SUMMARIES_KEY, false),
  showTurnDiffs: booleanPreference("opencode.7777.showTurnDiffs", true),
  wrapCodeBlocks: booleanPreference("opencode.7777.wrapCodeBlocks", false),
  shellToolPartsExpanded: booleanPreference("opencode.7777.shellToolPartsExpanded", false),
  editToolPartsExpanded: booleanPreference("opencode.7777.editToolPartsExpanded", false),
}

export function readFollowUpBehavior(): ComposerDelivery {
  return storageGet(FOLLOW_UP_BEHAVIOR_KEY) === "queue" ? "queue" : "steer"
}

export function writeFollowUpBehavior(value: ComposerDelivery) {
  storageSet(FOLLOW_UP_BEHAVIOR_KEY, value)
}

const TIMELINE_DETAIL_KEY = "opencode.7777.timelineDetail"

function isTimelineDetail(value: unknown): value is TimelineDetail {
  if (!value || typeof value !== "object") return false
  return timelineCategories.every((category) => {
    const entry = (value as Record<string, unknown>)[category]
    if (!entry || typeof entry !== "object" || !("placement" in entry)) return false
    if (entry.placement !== "separate" && entry.placement !== "grouped" && entry.placement !== "hidden") return false
    if (category === "shell" || category === "edit" || category === "thinking") {
      return "details" in entry && (entry.details === "collapsed" || entry.details === "expanded")
    }
    return !("details" in entry)
  })
}

export function readTimelineDetail() {
  const raw = storageGet(TIMELINE_DETAIL_KEY)
  if (!raw) return
  try {
    const value: unknown = JSON.parse(raw)
    if (isTimelineDetail(value)) return value
  } catch {
    // A malformed preference leaves the original compact controls in charge.
  }
}

export function writeTimelineDetail(value: TimelineDetail | undefined) {
  if (value === undefined) storageRemove(TIMELINE_DETAIL_KEY)
  else storageSet(TIMELINE_DETAIL_KEY, JSON.stringify(value))
}
