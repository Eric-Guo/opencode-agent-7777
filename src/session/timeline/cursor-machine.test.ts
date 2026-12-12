import { expect, test } from "bun:test"
import { EMPTY_TIMELINE_CURSOR, moveTimelineCursor, transitionTimelineCursor } from "./cursor-machine"

const prompts = ["first", "middle", "last"].map((id) => ({ id }))
const latest = () => undefined

test("steps from the live end through delivered prompts and stops at the oldest", () => {
  const first = transitionTimelineCursor(EMPTY_TIMELINE_CURSOR, { type: "jump.landed", id: "first" })
  const last = transitionTimelineCursor(EMPTY_TIMELINE_CURSOR, { type: "jump.landed", id: "last" })

  expect(moveTimelineCursor(EMPTY_TIMELINE_CURSOR, prompts, -1, latest)).toEqual({ type: "jump", id: "last" })
  expect(moveTimelineCursor(EMPTY_TIMELINE_CURSOR, prompts, 1, latest)).toBeUndefined()
  expect(moveTimelineCursor(last, prompts, -1, latest)).toEqual({ type: "jump", id: "middle" })
  expect(moveTimelineCursor(last, prompts, 1, latest)).toEqual({ type: "resume" })
  expect(moveTimelineCursor(first, prompts, -1, latest)).toBeUndefined()
})

test("uses the viewport after a manual scroll or when the selected prompt leaves the window", () => {
  const last = transitionTimelineCursor(EMPTY_TIMELINE_CURSOR, { type: "jump.landed", id: "last" })
  const middleInView = () => "middle"
  expect(moveTimelineCursor(last, prompts, -1, middleInView)).toEqual({ type: "jump", id: "middle" })
  expect(moveTimelineCursor(last, prompts.slice(0, 2), -1, middleInView)).toEqual({ type: "jump", id: "first" })

  const cleared = transitionTimelineCursor(last, { type: "clear" })
  expect(moveTimelineCursor(cleared, prompts, -1, middleInView)).toEqual({ type: "jump", id: "first" })
  expect(moveTimelineCursor(cleared, [], -1, middleInView)).toBeUndefined()
})
