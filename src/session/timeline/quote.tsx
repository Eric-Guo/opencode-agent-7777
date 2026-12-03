import type { SessionMessageInfo } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { createEffect, createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { quotePosition } from "@/composer/quote-position"
import { useLanguage } from "@/runtime/i18n/language"
import type { ComposerCardTarget } from "@/session/composer/region"
import { IDLE_QUOTE, transitionQuote, type QuoteEvent, type QuoteState } from "./quote-machine"
import { answerSelection, hasQuoteSource, quotedText, sameRange, type AnswerSelection } from "./quote-text"

export function TimelineQuote(props: {
  root: HTMLElement
  messages: SessionMessageInfo[]
  target: ComposerCardTarget
}) {
  const language = useLanguage()
  const [state, setState] = createSignal<QuoteState>(IDLE_QUOTE)
  const position = () => {
    const current = state()
    return current.status === "selected" ? current.position : undefined
  }
  const dispatch = (event: QuoteEvent) => setState((current) => transitionQuote(current, event))
  const clear = () => dispatch({ type: "clear" })
  let button: HTMLButtonElement | undefined

  // Only watch the rendered source while a selection is retained. Focusing the button
  // can move the native selection, so its change event alone cannot report a removed answer.
  const hasSelection = createMemo(() => state().status !== "idle")
  createEffect(() => {
    if (!hasSelection()) return
    const observer = new MutationObserver(() => {
      const current = state()
      if (current.status !== "idle" && !hasQuoteSource(props.root, current.quote)) clear()
    })
    observer.observe(props.root, { childList: true, characterData: true, subtree: true })
    onCleanup(() => observer.disconnect())
  })

  onMount(() => {
    const root = props.root
    const doc = root.ownerDocument
    const view = doc.defaultView!
    const viewport = root.closest('[data-slot="session-message-scroller"]')
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const measure = (quote: AnswerSelection) => {
      const position = quotePosition(
        quote.range.getBoundingClientRect(),
        viewport?.getBoundingClientRect(),
        view.innerWidth,
        view.innerHeight,
      )
      dispatch({ type: "measured", quote, position })
    }
    const read = () => {
      const current = state()
      if (current.status === "selected" && doc.activeElement === button && doc.getSelection()?.isCollapsed) return
      const selected = answerSelection(root, props.messages)
      if (selected) measure(selected)
      else clear()
    }
    const reposition = () => {
      const current = state()
      if (current.status !== "selected") return
      if (hasQuoteSource(root, current.quote)) measure(current.quote)
      else clear()
    }
    doc.addEventListener("selectionchange", read, options)
    doc.addEventListener("scroll", reposition, { ...options, capture: true, passive: true })
    view.addEventListener("resize", reposition, options)
    doc.addEventListener(
      "pointerdown",
      (event) => {
        // Browsers can coalesce the clear and the next drag into one selectionchange.
        if (state().status === "dismissed" && doc.getSelection()?.isCollapsed) clear()
        else if (event.target instanceof Node && !root.contains(event.target)) dispatch({ type: "dismiss" })
      },
      options,
    )
    doc.addEventListener(
      "keydown",
      (event) => {
        if (event.defaultPrevented || state().status !== "selected") return
        if (event.key === "Escape") {
          const focused = doc.activeElement === button
          dispatch({ type: "dismiss" })
          if (focused) root.closest<HTMLElement>("[data-scrollable]")?.focus({ preventScroll: true })
        }
        if (
          event.key === "Tab" &&
          !event.shiftKey &&
          position() &&
          doc.activeElement !== button &&
          (doc.activeElement === doc.body || root.contains(doc.activeElement) || doc.activeElement?.contains(root))
        ) {
          event.preventDefault()
          button?.focus({ preventScroll: true })
        }
      },
      options,
    )
    onCleanup(() => {
      controller.abort()
      clear()
    })
  })

  function add() {
    const current = state()
    if (current.status !== "selected" || !current.position) return
    const doc = props.root.ownerDocument
    const selection = doc.getSelection()
    const matches =
      selection?.rangeCount && !selection.isCollapsed
        ? sameRange(current.quote.source, selection.getRangeAt(0)) && selection.toString() === current.quote.text
        : doc.activeElement === button
    if (!matches || !hasQuoteSource(props.root, current.quote)) return clear()
    if (props.target.add({ type: "quote", text: quotedText(props.root, current.quote) })) {
      selection?.removeAllRanges()
      props.target.focus()
    }
    clear()
  }

  return (
    <Show when={position()}>
      {(place) => (
        <Button
          ref={button}
          type="button"
          variant="neutral"
          size="small"
          icon="outline-quote"
          class="fixed z-20 -translate-x-1/2 shadow-md"
          style={{ left: place().left + "px", top: place().top + "px" }}
          onMouseDown={(event: MouseEvent) => event.preventDefault()}
          onClick={add}
        >
          {language.t("session.quote.add")}
        </Button>
      )}
    </Show>
  )
}
