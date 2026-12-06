import { expect, test } from "bun:test"
import {
  createQueueState,
  isQueueReorder,
  projectQueueRows,
  queuedPromptRows,
  selectQueueBusy,
  selectQueueUndoing,
  transitionQueue,
  type QueueEdit,
  type QueuedPrompt,
} from "./queue-machine"

test("queue previews count files and presentation cards and retain legacy display text", () => {
  const queued = (id: string, payload: QueuedPrompt["payload"]): QueuedPrompt => ({
    id,
    sessionID: "session",
    type: "user",
    delivery: "queue",
    time: { created: 1 },
    payload,
  })
  const rows = queuedPromptRows([
    queued("mixed", {
      text: "Full prompt",
      files: [{ name: "src/index.ts", mime: "text/plain", data: "", source: { type: "inline" } }],
      metadata: {
        displayText: "Review these",
        attachments: [{ name: "notes.csv", path: "/work/notes.csv", mime: "text/csv" }, { name: "incomplete" }],
        comments: [
          { path: "src/index.ts", comment: "Inspect this line" },
          { type: "quote", text: "Earlier reply" },
          { type: "note", label: "Console", icon: "terminal", comment: "Inspect output" },
          { type: "browser", element: { selector: "#save", label: "Save" }, comment: "Inspect button" },
          { type: "note", label: "Missing icon" },
        ],
      },
    }),
    queued("legacy", { text: "Full prompt", metadata: { displayText: "Older preview" } }),
    queued("empty", { text: "Full prompt", metadata: { displayText: "", comments: [] } }),
  ])
  expect(rows).toEqual([
    { id: "mixed", key: "mixed", text: "Review these", attachments: 5 },
    { id: "legacy", key: "legacy", text: "Older preview", attachments: 0 },
    { id: "empty", key: "empty", text: "Full prompt", attachments: 0 },
  ])
})

test.each(["cancelled", "delivered"] as const)("%s settles Undo once without guessing from snapshots", (type) => {
  const initial = createQueueState()
  const running = transitionQueue(initial, { type: "requested", operation: { id: "queued", action: "undo" } }).state
  const settled = transitionQueue(running, { type, attempt: 1 })
  expect(settled.state).toEqual({ status: "idle", attempt: 1 })
  expect(settled.effects.map((effect) => effect.type)).toEqual(
    type === "cancelled" ? ["apply", "refresh"] : ["refresh"],
  )
  expect(transitionQueue(settled.state, { type: "succeeded", attempt: 1 })).toEqual({
    state: settled.state,
    effects: [],
  })
  expect(initial).toEqual({ status: "idle", attempt: 0 })
})

test("a retired attempt cannot settle a new operation, and disposal rejects requests", () => {
  const event = { type: "requested", operation: { id: "queued", action: "remove" } } as const
  const first = transitionQueue(createQueueState(), event).state
  expect(transitionQueue(first, event).state).toBe(first)
  const reset = transitionQueue(first, { type: "reset" }).state
  const second = transitionQueue(reset, event).state
  expect(transitionQueue(second, { type: "failed", attempt: 1, error: "old" }).state).toBe(second)
  expect(transitionQueue(second, { type: "succeeded", attempt: 1 }).state).toBe(second)
  const disposed = transitionQueue(second, { type: "disposed" }).state
  expect(transitionQueue(disposed, event)).toEqual({ state: { status: "disposed" }, effects: [] })
})

test("reorder claims the idle machine and settles only on its own result", () => {
  const initial = createQueueState()
  const request = { type: "reorder.requested" } as const
  const running = transitionQueue(initial, request).state
  expect(running).toEqual({ status: "reordering", attempt: 1 })
  expect(selectQueueBusy(running)).toBe(true)
  expect(selectQueueUndoing(running)).toBe(false)
  expect(transitionQueue(running, request).state).toBe(running)
  expect(transitionQueue(running, { type: "cancelled", attempt: 1 }).state).toBe(running)
  expect(transitionQueue(running, { type: "succeeded", attempt: 1 }).state).toBe(running)
  expect(transitionQueue(running, { type: "reorder.failed", attempt: 0, error: "old" }).state).toBe(running)
  const failure = { type: "reorder.failed", attempt: 1, error: "conflict" } as const
  expect(transitionQueue(running, failure)).toEqual({
    state: { status: "idle", attempt: 1 },
    effects: [{ type: "failed", error: "conflict" }, { type: "refresh" }],
  })
  const reset = transitionQueue(running, { type: "reset" }).state
  const next = transitionQueue(reset, request).state
  expect(transitionQueue(next, failure).state).toBe(next)
  expect(transitionQueue(next, { type: "reorder.succeeded", attempt: 2 })).toEqual({
    state: { status: "idle", attempt: 2 },
    effects: [{ type: "refresh" }],
  })
  expect(transitionQueue(running, { type: "disposed" })).toEqual({ state: { status: "disposed" }, effects: [] })
  expect(initial).toEqual({ status: "idle", attempt: 0 })
})

test("reorder requires a different, exact permutation", () => {
  expect(isQueueReorder(["a", "b", "c"], ["a", "c", "b"])).toBe(true)
  for (const after of [
    ["a", "b", "c"],
    ["a", "c"],
    ["a", "c", "c"],
    ["a", "c", "new"],
    ["a", "b", "c", "d"],
  ]) {
    expect(isQueueReorder(["a", "b", "c"], after)).toBe(false)
  }
})

test("reorder keeps one logical row per pair and includes unrelated arrivals and observed terminal changes", () => {
  const row = (id: string) => ({ id, key: id, text: id, attachments: 0 })
  const after = ["a", "d", "b", "c"]
  const moved = new Map([
    ["d", "D"],
    ["b", "B"],
    ["c", "C"],
  ])
  const entries = [row("a"), row("b"), row("d"), row("B"), row("D"), row("new")]
  expect(projectQueueRows(entries, new Map(), { after, moved, confirmed: false })).toEqual([
    row("a"),
    row("d"),
    row("b"),
    row("new"),
  ])
  const retired = entries.filter((row) => row.id !== "d")
  expect(projectQueueRows(retired, new Map(), { after, moved, confirmed: false })).toEqual([
    row("a"),
    { ...row("D"), key: "d" },
    row("b"),
    row("new"),
  ])
  expect(
    projectQueueRows(
      entries,
      new Map([
        ["B", "b"],
        ["D", "d"],
      ]),
      { after, moved, confirmed: true },
    ),
  ).toEqual([row("a"), { ...row("D"), key: "d" }, { ...row("B"), key: "b" }, row("new")])
  expect(projectQueueRows(entries, new Map())).toEqual([row("a"), row("b"), row("d"), row("B"), row("D"), row("new")])
})

test("only an uncommitted edit can return to the editor after a failed save", () => {
  const item: QueuedPrompt = {
    id: "msg_first",
    sessionID: "session",
    type: "user",
    delivery: "queue",
    time: { created: 1 },
    payload: { text: "queued" },
  }
  const edit: QueueEdit = {
    item,
    original: { draft: { prompt: "queued", attachments: [] }, before: "", after: "", opaqueComments: undefined },
    stash: { draft: { prompt: "previous draft", attachments: [] }, cursor: 3 },
  }
  const opened = transitionQueue(createQueueState(), { type: "edit.open", edit }).state
  const first = transitionQueue(opened, { type: "edit.confirm", kind: "changed" }).state
  const failure = { type: "failed", attempt: 1, error: "failed" } as const
  const retry = transitionQueue(first, failure)
  expect(retry.state.status).toBe("editing")
  expect(retry.effects.map((effect) => effect.type)).toEqual(["failed", "refresh"])
  const second = transitionQueue(retry.state, { type: "edit.confirm", kind: "changed" }).state
  expect(transitionQueue(second, failure).state).toBe(second)
  expect(transitionQueue(second, { type: "edit.committed", attempt: 1 }).state).toBe(second)
  const committed = transitionQueue(second, { type: "edit.committed", attempt: 2 }).state
  expect(transitionQueue(committed, { ...failure, attempt: 2 })).toEqual({
    state: { status: "idle", attempt: 2 },
    effects: [
      {
        type: "draft.restore",
        stash: { draft: { prompt: "previous draft", attachments: [] }, cursor: 3 },
        focus: true,
      },
      { type: "failed", error: "failed" },
      { type: "refresh" },
    ],
  })
  expect(transitionQueue(committed, { type: "reset" })).toEqual({ state: { status: "idle", attempt: 2 }, effects: [] })
  expect(transitionQueue(committed, { type: "disposed" }).effects).toEqual([
    { type: "draft.restore", stash: { draft: { prompt: "previous draft", attachments: [] }, cursor: 3 }, focus: false },
  ])
})
