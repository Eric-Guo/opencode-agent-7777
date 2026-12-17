import { expect, test } from "bun:test"
import { CLOSED_CARD_COMMENT, transitionCardComment } from "./card-comment-machine"

test("a dirty card comment keeps its draft through an outside dismiss or opening another card", () => {
  const owner = {}
  const first = transitionCardComment(CLOSED_CARD_COMMENT, { type: "opened", owner, key: "first" })
  const second = transitionCardComment(first, { type: "opened", owner, key: "second", comment: "Existing" })
  expect(second).toMatchObject({ key: "second", original: "Existing", value: "Existing" })
  const dirty = transitionCardComment(second, { type: "changed", key: "second", value: "" })

  expect(transitionCardComment(dirty, { type: "dismissed", key: "second" })).toBe(dirty)
  expect(transitionCardComment(dirty, { type: "opened", owner, key: "first" })).toBe(dirty)
  expect(transitionCardComment(dirty, { type: "changed", key: "first", value: "Ignore" })).toBe(dirty)
  expect(transitionCardComment(dirty, { type: "closed", key: "second" })).toEqual({ status: "closed" })
})

test("a retired card discards its unsaved edit, and a clean comment can dismiss", () => {
  const owner = {}
  const opened = { type: "opened", key: "original", owner, comment: "Saved" } as const
  const editing = transitionCardComment(CLOSED_CARD_COMMENT, opened)
  const dirty = transitionCardComment(editing, { type: "changed", key: "original", value: "Discard" })
  const retired = transitionCardComment(dirty, { type: "retired" })
  expect(retired).toEqual({ status: "closed" })
  expect(transitionCardComment(retired, { type: "changed", key: "original", value: "Ignore" })).toBe(retired)

  const reopened = transitionCardComment(retired, { ...opened, owner: {} })
  expect(reopened).toMatchObject({ key: "original", original: "Saved", value: "Saved" })
  expect(transitionCardComment(reopened, { type: "dismissed", key: "original" })).toEqual({ status: "closed" })
})
