export type QuestionKeyZone = "input" | "options" | "other"

export type QuestionKeyIntent =
  | { type: "dismiss" | "advance" | "commit" | "close-custom" }
  | { type: "move"; step: 1 | -1 }
  | { type: "edge"; to: "first" | "last" }
  | { type: "pick"; index: number }

type Key = Pick<
  KeyboardEvent,
  "key" | "keyCode" | "isComposing" | "repeat" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "defaultPrevented"
>

function available(event: Key) {
  return !event.defaultPrevented && !event.isComposing && event.keyCode !== 229
}

export function isQuestionBackKey(event: Key, mac: boolean) {
  if (!available(event) || event.shiftKey || event.ctrlKey) return false
  return mac
    ? event.metaKey && !event.altKey && event.key === "["
    : event.altKey && !event.metaKey && event.key === "ArrowLeft"
}

// Preserve compact shortcuts: horizontal arrows move between answers, and native
// buttons own Enter/Space. Custom-input Escape closes editing before dock dismissal.
export function questionKey(
  event: Key,
  context: { zone: QuestionKeyZone; editing: boolean; choiceCount: number },
): QuestionKeyIntent | undefined {
  if (!available(event)) return
  const mod = (event.metaKey || event.ctrlKey) && !event.altKey

  if (context.zone === "input") {
    if (event.key === "Escape") return { type: "close-custom" }
    if (!mod && event.key === "Enter" && !event.shiftKey) return { type: "commit" }
  }

  if (event.key === "Escape") return { type: "dismiss" }
  if (mod && event.key === "Enter") return event.repeat ? undefined : { type: "advance" }
  if (context.editing || context.zone === "input" || event.altKey || event.ctrlKey || event.metaKey) return
  if (!event.repeat && !event.shiftKey && /^[1-9]$/.test(event.key)) {
    const index = Number(event.key) - 1
    if (index < context.choiceCount) return { type: "pick", index }
  }
  if (context.zone !== "options") return
  if (event.key === "ArrowDown" || event.key === "ArrowRight") return { type: "move", step: 1 }
  if (event.key === "ArrowUp" || event.key === "ArrowLeft") return { type: "move", step: -1 }
  if (event.key === "Home") return { type: "edge", to: "first" }
  if (event.key === "End") return { type: "edge", to: "last" }
}
