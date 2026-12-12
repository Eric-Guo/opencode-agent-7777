import { expect, test } from "bun:test"
import { CLOSED_QUOTE_COMMENT, transitionQuoteComment } from "./quote-comment-machine"

test("a dirty quote keeps its draft through an outside dismiss or opening another card", () => {
  const owner = {}
  const first = transitionQuoteComment(CLOSED_QUOTE_COMMENT, { type: "opened", owner, key: "first" })
  const second = transitionQuoteComment(first, { type: "opened", owner, key: "second", comment: "Existing" })
  expect(second).toMatchObject({ key: "second", original: "Existing", value: "Existing" })
  const dirty = transitionQuoteComment(second, { type: "changed", key: "second", value: "" })

  expect(transitionQuoteComment(dirty, { type: "dismissed", key: "second" })).toBe(dirty)
  expect(transitionQuoteComment(dirty, { type: "opened", owner, key: "first" })).toBe(dirty)
  expect(transitionQuoteComment(dirty, { type: "changed", key: "first", value: "Ignore" })).toBe(dirty)
  expect(transitionQuoteComment(dirty, { type: "closed", key: "second" })).toEqual({ status: "closed" })
})

test("a retired quote discards its unsaved edit, and a clean quote can dismiss", () => {
  const owner = {}
  const opened = { type: "opened", key: "original", owner, comment: "Saved" } as const
  const editing = transitionQuoteComment(CLOSED_QUOTE_COMMENT, opened)
  const dirty = transitionQuoteComment(editing, { type: "changed", key: "original", value: "Discard" })
  const retired = transitionQuoteComment(dirty, { type: "retired" })
  expect(retired).toEqual({ status: "closed" })
  expect(transitionQuoteComment(retired, { type: "changed", key: "original", value: "Ignore" })).toBe(retired)

  const reopened = transitionQuoteComment(retired, { ...opened, owner: {} })
  expect(reopened).toMatchObject({ key: "original", original: "Saved", value: "Saved" })
  expect(transitionQuoteComment(reopened, { type: "dismissed", key: "original" })).toEqual({ status: "closed" })
})
