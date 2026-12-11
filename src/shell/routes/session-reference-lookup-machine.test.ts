import { expect, test } from "bun:test"
import { transitionSessionReferenceLookup } from "./session-reference-lookup-machine"

test("removal wins over a pending options response and a later rename", () => {
  const renamed = transitionSessionReferenceLookup({ status: "loading" }, { type: "renamed", title: "New title" })
  const removed = transitionSessionReferenceLookup(renamed, { type: "unavailable" })
  expect(transitionSessionReferenceLookup(removed, { type: "resolved", title: "Old title" })).toEqual({
    status: "unavailable",
  })
  expect(transitionSessionReferenceLookup(removed, { type: "renamed", title: "Other title" })).toEqual({
    status: "unavailable",
  })
})
