import { expect, test } from "bun:test"
import { transitionSessionReferenceLookup } from "./session-reference-lookup-machine"

test("uses the latest rename when a stale title lookup settles", () => {
  const first = transitionSessionReferenceLookup({ status: "loading" }, { type: "renamed", title: "First rename" })
  const latest = transitionSessionReferenceLookup(first, { type: "renamed", title: "Latest rename" })
  const resolved = transitionSessionReferenceLookup(latest, {
    type: "resolved",
    session: { title: "Old title", parentID: "parent" },
  })
  expect(resolved).toEqual({ status: "ready", title: "Latest rename", parentID: "parent" })
})

test("an unavailable reference ignores a late resolution and rename", () => {
  const removed = transitionSessionReferenceLookup({ status: "loading" }, { type: "unavailable" })
  const late = transitionSessionReferenceLookup(removed, { type: "resolved", session: { title: "Old title" } })
  expect(transitionSessionReferenceLookup(late, { type: "renamed", title: "Late rename" })).toEqual({
    status: "unavailable",
  })
})
