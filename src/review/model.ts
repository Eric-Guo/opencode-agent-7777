import type { OpenCodeClient, OpenCodeEvent } from "@opencode/client/promise"
import { abort } from "@opencode/util/abort"
import { createSignal, untrack } from "solid-js"
import { bounded, OperationTimeoutError } from "@/runtime/server/operation"
import {
  createReviewState,
  REVIEW_DIFF_TIMEOUT_MS,
  reviewRefreshForEvent,
  transitionReview,
  type ReviewEvent,
  type ReviewScope,
  type ReviewSource,
} from "./machine"

export type { ChangeMode, ReviewSource } from "./machine"

const FILE_CHANGE_DEBOUNCE_MS = 100

// The compact review owns one activation's reads. Diff rendering belongs to session-ui.
export function createReviewModel(
  input: ReviewScope & {
    client: { session: Pick<OpenCodeClient["session"], "diff">; vcs: Pick<OpenCodeClient["vcs"], "diff"> }
    signal: AbortSignal
  },
) {
  const [state, setState] = createSignal(createReviewState())
  let activeRead: AbortController | undefined
  let scheduled: ReturnType<typeof setTimeout> | undefined
  const clearScheduled = () => {
    clearTimeout(scheduled)
    scheduled = undefined
  }

  async function read(source: ReviewSource, signal: AbortSignal) {
    if (source.mode === "turn") return input.client.session.diff({ sessionID: input.sessionID, context: 3 }, { signal })
    if (source.mode === "range")
      return input.client.session.diff(
        { sessionID: input.sessionID, from: source.from, to: source.to, context: 3 },
        { signal },
      )
    const result = await input.client.vcs.diff(
      { location: { directory: input.directory }, mode: source.mode, base: source.base, context: 3 },
      { signal },
    )
    return result.data
  }

  function dispatch(event: ReviewEvent): Promise<void> | undefined {
    const previous = untrack(state)
    const next = transitionReview(previous, event)
    if (next === previous) return
    if (next.status !== "loading") {
      if (next.status === "disposed") abort(activeRead)
      activeRead = undefined
      setState(next)
      return
    }

    clearScheduled()
    abort(activeRead)
    const { attempt, source } = next
    const controller = new AbortController()
    activeRead = controller
    setState(next)
    return bounded((signal) => read(source, signal), {
      signal: controller.signal,
      timeoutMs: REVIEW_DIFF_TIMEOUT_MS,
    }).then(
      (diffs) => dispatch({ type: "loaded", attempt, diffs }),
      (error: unknown) =>
        dispatch(
          error instanceof OperationTimeoutError ? { type: "timed-out", attempt } : { type: "failed", attempt, error },
        ),
    )
  }

  const refresh = () => dispatch({ type: "refresh" }) ?? Promise.resolve()
  function dispose() {
    input.signal.removeEventListener("abort", dispose)
    clearScheduled()
    dispatch({ type: "dispose" })
  }
  if (input.signal.aborted) dispose()
  else input.signal.addEventListener("abort", dispose, { once: true })

  return {
    get state() {
      return state()
    },
    refresh,
    select: (source: ReviewSource) => dispatch({ type: "select", source }),
    event(event: OpenCodeEvent) {
      const action = reviewRefreshForEvent(untrack(state), input, event)
      if (action === "refresh") return void refresh()
      if (action === "debounce") {
        clearScheduled()
        scheduled = setTimeout(() => void refresh(), FILE_CHANGE_DEBOUNCE_MS)
      }
    },
    dispose,
  }
}

export type ReviewModel = ReturnType<typeof createReviewModel>
