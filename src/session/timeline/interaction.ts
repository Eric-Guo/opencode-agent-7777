import { createAutoScroll } from "@opencode/ui/hooks"
import { isScrollKeyTarget, scrollKey, scrollKeyOwner } from "@opencode/ui/scroll-view"
import { createEffect, on, onCleanup, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import {
  EMPTY_TIMELINE_CURSOR,
  moveTimelineCursor,
  transitionTimelineCursor,
  type TimelineCursor,
} from "./cursor-machine"
import { BOTTOM_THRESHOLD, isAwayFromEnd, timelineScrollAction, type TimelinePosition } from "./machine"

const CLEAR_CURSOR = { type: "clear" } as const

export function createSessionTimelineInteraction(input: {
  identity: Accessor<unknown>
  windowStart: Accessor<string | undefined>
}) {
  const [state, setState] = createStore({
    scroller: undefined as HTMLElement | undefined,
    content: undefined as HTMLElement | undefined,
    jump: false,
  })
  const follow = createAutoScroll({ working: () => true, bottomThreshold: BOTTOM_THRESHOLD })
  let readerInteracted = false
  let position = { top: 0, max: 0 }
  let cursor: TimelineCursor = EMPTY_TIMELINE_CURSOR
  const clearCursor = () => {
    cursor = transitionTimelineCursor(cursor, CLEAR_CURSOR)
  }
  const readPosition = () => {
    const el = state.scroller
    return el ? { top: el.scrollTop, max: el.scrollHeight - el.clientHeight } : { top: 0, max: 0 }
  }
  const updateJump = (current?: TimelinePosition) =>
    setState("jump", follow.userScrolled() && isAwayFromEnd(current ?? readPosition()))
  let historyAnchor: ResizeObserver | undefined
  const releaseAnchor = () => {
    historyAnchor?.disconnect()
    historyAnchor = undefined
  }
  onCleanup(releaseAnchor)
  const resume = () => {
    releaseAnchor()
    clearCursor()
    readerInteracted = false
    follow.resume()
    position = readPosition()
  }
  const promptRow = (id: string) =>
    state.content?.querySelector<HTMLElement>(`[data-timeline-row="UserMessage"][data-message-id="${CSS.escape(id)}"]`)

  const scrollToMatch = (top: number) => {
    const el = state.scroller
    if (!el) return
    clearCursor()
    releaseAnchor()
    readerInteracted = true
    follow.pause()
    // Only move the transcript. The embedding page can have a scroll container of its own.
    el.scrollTop = top
    follow.handleScroll()
    position = readPosition()
    updateJump(position)
  }
  const jumpToMessage = (id: string) => {
    const el = state.scroller
    const row = promptRow(id)
    if (!el || !row) return
    scrollToMatch(el.scrollTop + row.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientTop)
    el.focus({ preventScroll: true })
    cursor = transitionTimelineCursor(cursor, { type: "jump.landed", id })
  }
  const promptInView = (el: HTMLElement, prompts: readonly { id: string }[]) => {
    const top = el.getBoundingClientRect().top + el.clientTop
    const bottom = top + el.clientHeight
    const line = top + Math.min(100, el.clientHeight / 2)
    let nearest: string | undefined
    let distance = Infinity
    let preceding: string | undefined

    for (const { id } of prompts) {
      const box = promptRow(id)?.getBoundingClientRect()
      if (!box) continue
      if (box.top <= line) preceding = id
      if (box.bottom <= top || box.top >= bottom) continue
      if (box.top <= line && box.bottom >= line) return id
      const gap = Math.abs(box.top - line)
      if (gap >= distance) continue
      nearest = id
      distance = gap
    }

    return nearest ?? preceding ?? prompts[0]?.id
  }
  const navigateMessage = (direction: -1 | 1, prompts: readonly { id: string }[]) => {
    const el = state.scroller
    if (!el) return
    const current = readPosition()
    // A scroll key can arrive before the viewport's pending scroll event.
    if (Math.abs(current.top - position.top) > 0.5) clearCursor()
    const action = moveTimelineCursor(cursor, prompts, direction, () =>
      isAwayFromEnd(current) ? promptInView(el, prompts) : undefined,
    )
    if (action?.type === "jump") return jumpToMessage(action.id)
    if (action?.type !== "resume") return
    resume()
    el.focus({ preventScroll: true })
  }

  createEffect(on(input.identity, resume))
  createEffect(on(input.windowStart, clearCursor, { defer: true }))

  // createAutoScroll observes both elements and pins in the resize delivery. While reading,
  // content or composer growth can reveal Jump to latest without a viewport scroll event.
  createEffect(() => {
    updateJump()
    if (!follow.userScrolled()) return
    const observer = new ResizeObserver(() => updateJump())
    if (state.scroller) observer.observe(state.scroller)
    if (state.content) observer.observe(state.content)
    onCleanup(() => observer.disconnect())
  })

  const markUserScroll = (target?: EventTarget | null) => {
    const element = target instanceof Element ? target : undefined
    const nested = element?.closest("[data-scrollable]")
    if (nested && nested !== state.scroller) return
    follow.handleInteraction()
  }

  return {
    scroller: () => state.scroller,
    scroll: state,
    actions: { resume, jumpToMessage, navigateMessage, scrollToMatch },
    view: {
      preserveReadingPosition: () => {
        const viewport = state.scroller
        const content = state.content
        if (!viewport || !content) return
        const top = viewport.getBoundingClientRect().top
        const anchor = Array.from(content.querySelectorAll(".chat-turn")).find(
          (turn) => turn.getBoundingClientRect().bottom > top,
        )
        if (!anchor) return
        releaseAnchor()
        follow.pause()
        const offset = anchor.getBoundingClientRect().top
        const restore = () => {
          if (!anchor.isConnected) return releaseAnchor()
          viewport.scrollTop += anchor.getBoundingClientRect().top - offset
        }
        return () => {
          restore()
          // Offscreen message parts acquire their measured heights after the prepend.
          historyAnchor = new ResizeObserver(restore)
          historyAnchor.observe(content)
        }
      },
      markInput: () => {
        releaseAnchor()
        readerInteracted = true
      },
      onKeyDown: (event: KeyboardEvent) => {
        const el = state.scroller
        const key = scrollKey(event)
        if (!el || !key || !isScrollKeyTarget(event.target, key)) return
        if (scrollKeyOwner(el, event.target, key) !== el) return
        if (key === "up" || key === "page-up" || key === "home") {
          position = readPosition()
          follow.pause()
        }
      },
      setScrollRef: (element: HTMLElement | undefined) => {
        setState("scroller", element)
        follow.scrollRef(element)
      },
      setContentRef: (element: HTMLElement | undefined) => {
        setState("content", element)
        follow.contentRef(element)
      },
      onScroll: () => {
        const previous = position
        position = readPosition()
        if (Math.abs(position.top - previous.top) > 0.5) clearCursor()
        const action = timelineScrollAction({
          previous,
          current: position,
          readerInteracted,
          paused: follow.userScrolled(),
        })
        if (action === "pin") return follow.scrollToBottom()
        if (action === "forward") follow.handleScroll()
        updateJump(position)
      },
      markUserScroll,
    },
  }
}
