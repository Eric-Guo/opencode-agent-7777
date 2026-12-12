import { expect, test } from "bun:test"
import { createSessionCompactState, transitionSessionCompact } from "./machine"

test("claims admission synchronously and drops results from an older attempt", () => {
  const admitting = transitionSessionCompact(createSessionCompactState(), { type: "requested" })
  expect(admitting).toEqual({ status: "admitting", attempt: 1, observed: false })
  expect(transitionSessionCompact(admitting, { type: "requested" })).toBe(admitting)

  const idle = transitionSessionCompact(admitting, { type: "settled", attempt: 1 })
  const next = transitionSessionCompact(idle, { type: "requested" })
  expect(next).toEqual({ status: "admitting", attempt: 2, observed: false })
  expect(transitionSessionCompact(next, { type: "settled", attempt: 1 })).toBe(next)
  expect(transitionSessionCompact(next, { type: "observed", attempt: 1 })).toBe(next)
})

test("holds admission while an unknown result is reconciled and accepts a late server event", () => {
  const admitting = transitionSessionCompact(createSessionCompactState(), { type: "requested" })
  const reconciling = transitionSessionCompact(admitting, { type: "uncertain", attempt: 1 })
  expect(reconciling).toEqual({ status: "reconciling", attempt: 1, observed: false })
  expect(transitionSessionCompact(reconciling, { type: "requested" })).toBe(reconciling)

  const observed = transitionSessionCompact(reconciling, { type: "observed", attempt: 1 })
  expect(observed).toEqual({ status: "reconciling", attempt: 1, observed: true })
  expect(transitionSessionCompact(observed, { type: "settled", attempt: 1 })).toEqual({
    status: "idle",
    attempt: 1,
  })
})

test("confirmed or disposed attempts do not start reconciliation", () => {
  const admitting = transitionSessionCompact(createSessionCompactState(), { type: "requested" })
  const observed = transitionSessionCompact(admitting, { type: "observed", attempt: 1 })
  expect(transitionSessionCompact(observed, { type: "uncertain", attempt: 1 })).toBe(observed)

  const disposed = transitionSessionCompact(observed, { type: "disposed" })
  expect(disposed).toEqual({ status: "disposed", attempt: 1 })
  expect(transitionSessionCompact(disposed, { type: "requested" })).toBe(disposed)
  expect(transitionSessionCompact(disposed, { type: "settled", attempt: 1 })).toBe(disposed)
})
