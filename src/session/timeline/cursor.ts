import {
  EMPTY_TIMELINE_CURSOR,
  moveTimelineCursor,
  transitionTimelineCursor,
  type TimelineCursor,
} from "./cursor-machine"
import { isAwayFromEnd, type TimelinePosition } from "./machine"

const CLEAR_CURSOR = { type: "clear" } as const

export function createTimelineCursor(input: {
  viewport: { scroller: HTMLElement | undefined; content: HTMLElement | undefined }
  checkScroll: () => TimelinePosition
  scrollTo: (top: number) => void
  resume: () => void
}) {
  let cursor: TimelineCursor = EMPTY_TIMELINE_CURSOR
  const clear = () => {
    cursor = transitionTimelineCursor(cursor, CLEAR_CURSOR)
  }
  const promptRow = (id: string) =>
    input.viewport.content?.querySelector<HTMLElement>(
      `[data-timeline-row="UserMessage"][data-message-id="${CSS.escape(id)}"]`,
    )

  const jumpToMessage = (id: string) => {
    const el = input.viewport.scroller
    const row = promptRow(id)
    if (!el || !row) return
    input.scrollTo(el.scrollTop + row.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientTop)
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
    const el = input.viewport.scroller
    if (!el) return
    const current = input.checkScroll()
    const action = moveTimelineCursor(cursor, prompts, direction, () =>
      isAwayFromEnd(current) ? promptInView(el, prompts) : undefined,
    )
    if (action?.type === "jump") return jumpToMessage(action.id)
    if (action?.type !== "resume") return
    input.resume()
    el.focus({ preventScroll: true })
  }

  return { clear, jumpToMessage, navigateMessage }
}
