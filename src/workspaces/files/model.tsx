import { abort } from "@opencode/util/abort"
import { createSignal, untrack } from "solid-js"
import type { OpencodeClient } from "@/runtime/server/client-compact"
import { bounded } from "@/runtime/server/operation"
import { INITIAL_FILE_SEARCH_STATE, transitionFileSearch, type FileSearchEvent } from "./search-machine"

type FileSearchScope = { client: Pick<OpencodeClient, "file">; directory: string }

// Each consumer owns its search, including its cancellation handle and published results.
export function createFileSearch(scope: () => FileSearchScope | undefined) {
  const [search, setSearch] = createSignal(INITIAL_FILE_SEARCH_STATE)
  let pending: AbortController | undefined

  const dispatch = (event: FileSearchEvent) => {
    const previous = untrack(search)
    const next = transitionFileSearch(previous, event)
    if (next === previous) return false
    setSearch(next)
    return true
  }
  const clear = () => {
    abort(pending)
    pending = undefined
    dispatch({ type: "search.cleared" })
  }

  async function find(query: string, filesOnly: boolean, signal?: AbortSignal): Promise<string[]> {
    if (signal?.aborted) return []
    clear()
    const active = scope()
    if (!active || !query.trim()) return []
    const controller = new AbortController()
    pending = controller
    dispatch({ type: "search.requested" })
    const attempt = untrack(search).attempt
    const cancel = () => {
      dispatch({ type: "search.cancelled", attempt })
      abort(controller)
    }
    signal?.addEventListener("abort", cancel, { once: true })
    try {
      const input = { location: { directory: active.directory }, query }
      const result = filesOnly
        ? await active.client.file.find({ ...input, type: "file", limit: 200 }, { signal: controller.signal })
        : await bounded((signal) => active.client.file.find({ ...input, limit: 50 }, { signal }), {
            signal: controller.signal,
          })
      const paths = result.data.map((entry) => entry.path)
      const results = filesOnly ? paths : [...new Set(paths)]
      return dispatch({ type: "search.succeeded", attempt, paths: results }) ? results : []
    } catch (error) {
      dispatch({ type: "search.failed", attempt, error: String(error) })
      return []
    } finally {
      signal?.removeEventListener("abort", cancel)
      if (pending === controller) pending = undefined
    }
  }

  return {
    state: {
      get status() {
        return search().status
      },
      get paths() {
        return search().paths
      },
      get error() {
        return search().error
      },
    },
    clear,
    searchFiles: (query: string) => find(query, true),
    searchFilesAndDirectories: (query: string, signal?: AbortSignal) => find(query, false, signal),
  }
}
