import { expect, test } from "bun:test"
import type { Turn } from "@cybros/agent"
import { projectTurn, updateLive, type Frame, type Snapshot } from "./chat"
import { latestDialogs, loadTurns } from "./session-history"
import { timeline } from "./timeline"

function reply(n: number, origin: string | null = null): Turn {
  return {
    public_id: String(n),
    position: n,
    kind: "direct_reply",
    origin,
    role: "assistant",
    status: "completed",
    created_at: "2026-11-04T00:00:00Z",
    input_public_id: "in" + n,
    active_variant: {
      public_id: "v" + n,
      content: "reply " + n,
      prompt_text: "prompt " + n,
      run_public_id: null,
    },
  } as Turn
}
test("the selected and actual response models come from the active variant through regeneration", () => {
  const turn = reply(1)
  turn.active_variant!.model = { provider_id: "backup", model_ref: "fallback", reasoning_enabled: null, reasoning_effort: null }
  turn.active_variant!.model_selection = { source: "explicit", model: "original/route" }
  turn.running_variant = {
    ...turn.active_variant!,
    public_id: "candidate",
    model: { ...turn.active_variant!.model, provider_id: "new", model_ref: "candidate" },
  }
  expect(projectTurn(turn).responseModel).toEqual({ actual: "backup/fallback", selected: "original/route" })
  turn.active_variant!.model_selection = { source: "default", model: "original/route" }
  expect(projectTurn(turn).responseModel?.selected).toBeUndefined()
})

test("a summary model cannot replace the conversation's response model or add a delivered prompt", () => {
  const turn = reply(2)
  turn.kind = "compaction_summary"
  turn.role = "user"
  turn.active_variant!.model = {
    provider_id: "other",
    model_ref: "summary",
    reasoning_enabled: null,
    reasoning_effort: null,
  }
  turn.active_variant!.model_selection = { source: "explicit", model: "other/summary" }
  const summary = projectTurn(turn)
  expect(summary.kind).toBe("summary")
  expect(summary.prompt).toBeNull()
  expect(summary.responseModel).toBeUndefined()
})

test.each([
  [8, false],
  [9, false],
  [10, true],
] as const)("derives older history from a short page of %i dialogs", async (count, expected) => {
  const reads: (number | undefined)[] = []
  const history = await loadTurns(async (cursor) => {
    reads.push(cursor)
    return {
      items: Array.from({ length: count }, (_, index) => reply(index + 1)),
      before_position: 1,
      after_position: count,
    }
  })
  expect(reads).toEqual([undefined])
  expect(history.hasOlder).toBe(expected)
  expect(history.turns).toHaveLength(Math.min(9, count))
})

test("reads backwards past kernel receipts to hydrate exactly nine user dialogs", async () => {
  const before: (number | undefined)[] = []
  const { turns: rows, hasOlder } = await loadTurns(async (cursor) => {
    before.push(cursor)
    const items =
      cursor === undefined
        ? [reply(11), ...Array.from({ length: 35 }, (_, i) => reply(i + 12, "task_result"))]
        : Array.from({ length: 10 }, (_, i) => reply(i + 1))
    return { items, before_position: items[0].position, after_position: items.at(-1)!.position }
  })
  expect(hasOlder).toBe(true)
  expect(before).toEqual([undefined, 11])
  expect(rows.filter((row) => row.prompt !== null).map((row) => row.id)).toEqual([
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "10",
    "11",
  ])
  expect(rows.at(-1)?.text).toBe("reply 46")
  const snapshot: Snapshot = {
    turns: rows,
    decisions: [],
    busy: true,
    problem: null,
    pending: [
      { id: "in11", text: "already materialized", created: 0 },
      { id: "new", text: "pending", created: 0 },
    ],
  }
  const doc = timeline("chat", snapshot, {})
  expect(doc.messages.filter((m) => m.type === "user").map((m) => m.text)).toEqual([
    "prompt 4",
    "prompt 5",
    "prompt 6",
    "prompt 7",
    "prompt 8",
    "prompt 9",
    "prompt 10",
    "prompt 11",
    "pending",
  ])
})

test("a reset clears only its own candidate and settled content replaces partial text", () => {
  const live: Record<string, string> = {}
  const frame = (type: string, variant: string, text = ""): Frame => ({
    type,
    variant_public_id: variant,
    turn_public_id: "1",
    text,
  })
  updateLive(live, frame("text_delta", "old", "stale"))
  updateLive(live, frame("text_delta", "v1", "hello"))
  updateLive(live, frame("text_delta", "v1", " world"))
  updateLive(live, frame("reasoning_delta", "old", "superseded"))
  updateLive(live, frame("reasoning_delta", "v1", "current thought"))
  updateLive(live, frame("stream_reset", "old"))
  updateLive(live, frame("reasoning_delta", "old", "late thought"))
  const row = projectTurn(reply(1))
  const snapshot = { turns: [{ ...row, status: "running" }], decisions: [], busy: true, pending: [], problem: null }
  expect(timeline("chat", snapshot, live).messages.at(-1)).toMatchObject({
    content: [
      { type: "reasoning", text: "current thought" },
      { type: "text", text: "hello world" },
    ],
  })
  updateLive(live, frame("turn", "v1"))
  expect(live).toEqual({ "1/old/reasoning": "late thought" })
  expect(timeline("chat", { ...snapshot, turns: latestDialogs([row]) }, live).messages.at(-1)).toMatchObject({
    content: [{ type: "text", text: "reply 1" }],
  })
})

test("a regenerating answer streams and steers its candidate without inheriting the previous answer's files", () => {
  const turn = reply(8)
  turn.running_variant = {
    ...turn.active_variant!,
    public_id: "candidate",
    run_public_id: "new-run",
    status: "running",
    content: null,
  }
  expect(projectTurn(turn)).toMatchObject({
    variant: "candidate",
    run: "new-run",
    status: "running",
    files: false,
    review: false,
  })
})

test("a standalone user variant contributes one prompt and no assistant reply", () => {
  const message = reply(3)
  message.kind = "message"
  message.role = "user"
  const turns = [projectTurn(message), projectTurn(reply(4))]
  const snapshot = { turns, decisions: [], busy: false, pending: [], problem: null }
  expect(timeline("chat", snapshot, {}).messages.map((row) => row.type)).toEqual(["user", "user", "assistant"])
})
