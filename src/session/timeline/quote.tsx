import type { SessionMessageInfo } from "@opencode/client/promise"
import { Timeline } from "@opencode/session-ui/timeline/projection"
import { Button } from "@opencode/ui/button"
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { ComposerCardTarget } from "@/session/composer/region"

const answerBody =
  '[data-slot="session-turn-assistant-content"] [data-component="text-part"] > [data-slot="text-part-body"]'
const controls = 'button, input, textarea, select, [role="button"], [data-component="markdown-echarts"]'

function elementOf(node: Node) {
  return node instanceof Element ? node : node.parentElement
}

function answerSelection(root: HTMLElement, messages: readonly SessionMessageInfo[]) {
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
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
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
  return { text, body, range: range.cloneRange() }
}

export function TimelineQuote(props: {
  root: HTMLElement
  messages: SessionMessageInfo[]
  target: ComposerCardTarget
}) {
  const language = useLanguage()
  const [quote, setQuote] = createSignal<
    NonNullable<ReturnType<typeof answerSelection>> & { left: number; top: number }
  >()
  let button: HTMLButtonElement | undefined
  const dismiss = () => setQuote(undefined)
  onMount(() => {
    const root = props.root
    const doc = root.ownerDocument
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const read = () => {
      if (button && doc.activeElement === button) return
      const selected = answerSelection(root, props.messages)
      if (!selected) return dismiss()
      const rect = selected.range.getBoundingClientRect()
      const viewport = root.closest('[data-slot="session-message-scroller"]')?.getBoundingClientRect()
      const top = Math.max(4, viewport?.top ?? 0)
      const bottom = Math.min(window.innerHeight, viewport?.bottom ?? window.innerHeight)
      if (rect.bottom <= top || rect.top >= bottom) return dismiss()
      setQuote({
        ...selected,
        left: Math.max(90, Math.min(window.innerWidth - 90, rect.left + rect.width / 2)),
        top: Math.min(bottom - 34, Math.max(top, rect.top - 34)),
      })
    }
    doc.addEventListener("selectionchange", read, options)
    const reposition = () => {
      if (quote()) read()
    }
    doc.addEventListener("scroll", reposition, { ...options, capture: true })
    window.addEventListener("resize", reposition, options)
    doc.addEventListener(
      "pointerdown",
      (event) => {
        if (event.target instanceof Node && !root.contains(event.target)) dismiss()
      },
      options,
    )
    doc.addEventListener(
      "keydown",
      (event) => {
        if (!quote() || event.defaultPrevented) return
        if (event.key === "Escape") {
          if (doc.activeElement === button)
            root.closest<HTMLElement>("[data-scrollable]")?.focus({ preventScroll: true })
          dismiss()
        }
        if (
          event.key === "Tab" &&
          !event.shiftKey &&
          doc.activeElement !== button &&
          (doc.activeElement === doc.body || root.contains(doc.activeElement) || doc.activeElement?.contains(root))
        ) {
          event.preventDefault()
          button?.focus({ preventScroll: true })
        }
      },
      options,
    )
    onCleanup(() => controller.abort())
  })

  function add() {
    const selected = quote()
    if (!selected || !props.root.contains(selected.body)) return dismiss()
    if (props.target.add({ type: "quote", text: selected.text })) {
      props.root.ownerDocument.getSelection()?.removeAllRanges()
      props.target.focus()
    }
    dismiss()
  }

  return (
    <Show when={quote()}>
      {(selected) => (
        <Button
          ref={button}
          type="button"
          variant="neutral"
          size="small"
          icon="outline-quote"
          class="fixed z-20 -translate-x-1/2 shadow-md"
          style={{ left: selected().left + "px", top: selected().top + "px" }}
          onMouseDown={(event: MouseEvent) => event.preventDefault()}
          onClick={add}
        >
          {language.t("session.quote.add")}
        </Button>
      )}
    </Show>
  )
}
