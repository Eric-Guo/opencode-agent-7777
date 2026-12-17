import { createEffect, createMemo, createSignal, onCleanup, untrack, type Accessor } from "solid-js"
import {
  CLOSED_SEARCH,
  transitionTimelineSearch,
  type TimelineSearchEvent,
  type TimelineSearchState,
} from "./search-machine"
import { timelineSearchRanges } from "./search-ranges"

// The registry belongs to the document. A nested transcript must only retire its own ranges.
function highlight(name: string, ranges: readonly Range[], priority: number) {
  if (!ranges.length || !globalThis.CSS?.highlights || typeof Highlight === "undefined") return
  const registry = CSS.highlights
  const marks = registry.get(name) ?? new Highlight()
  marks.priority = priority
  for (const range of ranges) marks.add(range)
  if (!registry.has(name)) registry.set(name, marks)
  onCleanup(() => {
    for (const range of ranges) marks.delete(range)
    if (!marks.size && registry.get(name) === marks) registry.delete(name)
  })
}

export function createTranscriptSearch(input: {
  viewport: Accessor<HTMLElement | undefined>
  scrollTo?: (top: number) => void
}) {
  const [state, setState] = createSignal<TimelineSearchState>(CLOSED_SEARCH)
  const dispatch = (event: TimelineSearchEvent) => setState((current) => transitionTimelineSearch(current, event))
  const view = createMemo(() => {
    const current = state()
    if (current.status === "open") return current
  })
  const query = createMemo(() => view()?.value.trim())
  const hits = createMemo(() => view()?.hits)
  const active = () => {
    const current = view()
    return current?.hits[current.index]?.range
  }
  let field: HTMLInputElement | undefined
  let opener: HTMLElement | undefined

  createEffect(() => highlight("oc-7777-find", hits()?.map((hit) => hit.range) ?? [], 0))
  createEffect(() => {
    const range = active()
    if (range) highlight("oc-7777-find-active", [range], 1)
  })

  // All nine dialogs are mounted. Observe the rendered text only while a query is active.
  createEffect(() => {
    const text = query()
    if (!text) return
    const viewport = input.viewport()
    if (!viewport) return
    let frame: number | undefined
    const observer = new MutationObserver(() => {
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        dispatch({ type: "sync", hits: timelineSearchRanges(viewport, text) })
      })
    })
    observer.observe(viewport, {
      subtree: true,
      childList: true,
      characterData: true,
      attributeFilter: ["hidden", "open", "data-echarts-source", "data-echarts-ready", "data-mermaid-ready"],
    })
    onCleanup(() => {
      observer.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
    })
  })

  function reveal() {
    const viewport = input.viewport()
    const range = active()
    if (!viewport || !range || !viewport.contains(range.startContainer)) return
    const box = range.getBoundingClientRect()
    const top =
      viewport.scrollTop + box.top - viewport.getBoundingClientRect().top - (viewport.clientHeight - box.height) / 2
    const block = range.startContainer.parentElement?.closest<HTMLElement>('pre, [data-component="markdown-table"]')
    if (block && block.scrollWidth > block.clientWidth) {
      const bounds = block.getBoundingClientRect()
      if (box.left < bounds.left || box.right > bounds.right)
        block.scrollLeft += box.left - bounds.left - Math.max(0, (bounds.width - box.width) / 2)
    }
    if (input.scrollTo) input.scrollTo(top)
    else viewport.scrollTop = top
  }

  function open(origin: HTMLElement) {
    if (!untrack(view)) opener = origin
    dispatch({ type: "open" })
    queueMicrotask(() => {
      if (!field?.isConnected || !view()) return
      field.focus({ preventScroll: true })
      field.select()
    })
  }

  function close(restore = true) {
    dispatch({ type: "close" })
    if (restore) (opener?.isConnected ? opener : input.viewport())?.focus({ preventScroll: true })
    opener = undefined
    field = undefined
  }

  return {
    view,
    open,
    close,
    setInput: (el: HTMLInputElement) => (field = el),
    setValue(value: string) {
      const viewport = input.viewport()
      const text = value.trim()
      const hits = viewport && text ? timelineSearchRanges(viewport, text) : []
      dispatch({ type: "query", value, hits })
      reveal()
    },
    move(delta: -1 | 1) {
      dispatch({ type: "move", delta })
      reveal()
    },
  }
}

export type TimelineSearchController = ReturnType<typeof createTranscriptSearch>
