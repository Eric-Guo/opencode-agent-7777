import { abort } from "@opencode/util/abort"
import { batch, createComputed, createSignal, onCleanup, untrack, type Accessor } from "solid-js"
import {
  INITIAL_MENTION_SEARCH_STATE,
  MENTION_DEBOUNCE_MS,
  MENTION_SEARCH_TIMEOUT_MS,
  selectMentionItems,
  selectMentionSearchStatus,
  transitionMentionSearch,
  type MentionSearchEffect,
  type MentionSearchEvent,
  type MentionSearchState,
} from "./mention-search-machine"

// File and session reads run independently. Each has one active attempt, timer and cancellation signal.
export function createMentionSearch<T>(
  owner: Accessor<unknown>,
  query: Accessor<string | undefined>,
  search: (query: string, signal: AbortSignal) => readonly T[] | Promise<readonly T[]>,
  options?: { searchEmpty?: boolean },
) {
  const [state, setState] = createSignal<MentionSearchState<T>>(INITIAL_MENTION_SEARCH_STATE)
  let timer: ReturnType<typeof setTimeout> | undefined
  let request: AbortController | undefined

  function dispatch(event: MentionSearchEvent<T>) {
    const previous = untrack(state)
    const next = transitionMentionSearch(previous, event)
    if (next.state === previous) return
    batch(() => {
      setState(next.state)
      next.effects.forEach(run)
    })
  }

  function run(effect: MentionSearchEffect) {
    clearTimeout(timer)
    if (effect.type === "cancel") {
      abort(request)
      request = undefined
      return
    }
    const { attempt, owner } = effect
    if (effect.type === "debounce") {
      timer = setTimeout(() => dispatch({ type: "debounce.fired", attempt, owner }), MENTION_DEBOUNCE_MS)
      return
    }
    const controller = new AbortController()
    request = controller
    timer = setTimeout(() => dispatch({ type: "timed-out", attempt, owner }), MENTION_SEARCH_TIMEOUT_MS)
    void Promise.try(() => search(effect.query, controller.signal)).then(
      (items) => dispatch({ type: "resolved", attempt, owner, items }),
      () => dispatch({ type: "failed", attempt, owner }),
    )
  }

  createComputed(() => {
    const value = query()
    const source = value === undefined ? undefined : owner()
    untrack(() =>
      dispatch(
        value === undefined
          ? { type: "context.closed" }
          : { type: "context.changed", query: value, owner: source, searchEmpty: options?.searchEmpty },
      ),
    )
  })
  onCleanup(() => dispatch({ type: "disposed" }))

  return {
    items: () => selectMentionItems(state(), owner(), query() ?? ""),
    status: () => selectMentionSearchStatus(state(), owner(), query() ?? ""),
  }
}
