import type { SessionMessageInfo } from "@opencode/client/promise"
import { Timeline } from "@opencode/session-ui/timeline/projection"

const answerBody =
  '[data-slot="session-turn-assistant-content"] [data-component="text-part"] > [data-slot="text-part-body"]'
const controls = 'button, input, textarea, select, [role="button"], [data-component="markdown-echarts"]'

function elementOf(node: Node) {
  return node instanceof Element ? node : node.parentElement
}

export function answerSelection(root: HTMLElement, messages: readonly SessionMessageInfo[]) {
  const selection = root.ownerDocument.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return
  const range = selection.getRangeAt(0)
  const first = elementOf(range.startContainer)?.closest(answerBody)
  const last = elementOf(range.endContainer)?.closest(answerBody)
  if (!first || !last || !root.contains(first) || !root.contains(last)) return
  if (elementOf(range.startContainer)?.closest(controls) || elementOf(range.endContainer)?.closest(controls)) return
  const body = first === last ? first : elementOf(range.commonAncestorContainer)
  if (!body) return
  if (first !== last) {
    // Two adjacent Markdown parts can belong to one answer. The shared projection owns their IDs.
    const partID = (element: Element) => element.closest<HTMLElement>("[data-timeline-part-id]")?.dataset.timelinePartId
    const start = partID(first)
    const end = partID(last)
    if (
      !start ||
      !end ||
      !messages.some(
        (message) =>
          message.type === "assistant" &&
          Timeline.resolveContent(message, start)?.type === "text" &&
          Timeline.resolveContent(message, end)?.type === "text",
      )
    )
      return
    const walker = root.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT)
    walker.currentNode = range.startContainer
    for (let node = walker.nextNode(); node && range.intersectsNode(node); node = walker.nextNode()) {
      if (node.textContent?.trim() && !elementOf(node)?.closest(answerBody)) return
      if (node === range.endContainer) break
    }
  }
  for (const control of body.querySelectorAll(controls)) {
    if (range.intersectsNode(control)) return
  }
  const text = selection.toString()
  if (!text.trim()) return
  return { text, range: range.cloneRange(), source: new StaticRange(range) }
}

export type AnswerSelection = NonNullable<ReturnType<typeof answerSelection>>

export function sameRange(a: AbstractRange, b: AbstractRange) {
  return (
    a.startContainer === b.startContainer &&
    a.endContainer === b.endContainer &&
    a.startOffset === b.startOffset &&
    a.endOffset === b.endOffset
  )
}

export function hasQuoteSource(root: HTMLElement, quote: AnswerSelection) {
  // A live Range moves to the parent when Markdown replaces its selected nodes.
  return sameRange(quote.source, quote.range) && root.contains(quote.range.commonAncestorContainer)
}
