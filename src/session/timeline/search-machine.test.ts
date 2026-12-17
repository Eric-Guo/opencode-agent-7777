import { afterEach, beforeEach, expect, test } from "bun:test"
import { installDOM } from "@/test/dom"
import { CLOSED_SEARCH, transitionTimelineSearch as transition } from "./search-machine"

let cleanup: VoidFunction
beforeEach(() => (cleanup = installDOM()))
afterEach(() => cleanup())

const hit = (partID: string, occurrence = 0) => ({ partID, occurrence, range: document.createRange() })

test("Find wraps, refocuses without resetting, and starts a new query at the first hit", () => {
  const open = transition(CLOSED_SEARCH, { type: "open" })
  expect(transition(open, { type: "move", delta: 1 })).toBe(open)
  const results = transition(open, { type: "query", value: "answer", hits: [hit("a"), hit("b")] })
  const last = transition(results, { type: "move", delta: -1 })
  expect(last).toMatchObject({ index: 1 })
  expect(transition(last, { type: "open" })).toBe(last)
  expect(transition(last, { type: "move", delta: 1 })).toMatchObject({ index: 0 })
  expect(transition(last, { type: "query", value: "", hits: [] })).toEqual({
    status: "open",
    value: "",
    hits: [],
    index: 0,
  })
})

test("a streamed replacement keeps the active occurrence until its part leaves the window", () => {
  const first = transition(transition(CLOSED_SEARCH, { type: "open" }), {
    type: "query",
    value: "find",
    hits: [hit("prompt"), hit("answer"), hit("answer", 1)],
  })
  const last = transition(first, { type: "move", delta: -1 })
  const replacement = hit("answer", 1)
  const synced = transition(last, { type: "sync", hits: [hit("answer"), replacement, hit("next")] })
  expect(synced).toMatchObject({ index: 1 })
  if (synced.status !== "open") throw new Error("Expected open Find")
  expect(synced.hits[synced.index]).toBe(replacement)
  const removed = transition(synced, { type: "sync", hits: [hit("next")] })
  expect(removed).toMatchObject({ index: 0 })
  expect(transition(removed, { type: "sync", hits: [hit("next"), hit("answer", 1)] })).toMatchObject({ index: 0 })

  const closed = transition(removed, { type: "close" })
  expect(transition(closed, { type: "sync", hits: [replacement] })).toBe(closed)
  expect(transition(closed, { type: "move", delta: 1 })).toBe(closed)
  expect(CLOSED_SEARCH).toEqual({ status: "closed" })
})
