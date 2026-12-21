import { createSignal, For, onCleanup, Show } from "solid-js"
import type { JobSubagent } from "@opencode/client/promise"
import { Popover } from "@opencode/ui/popover"
import { openRecentSession } from "@/home/sessions/switcher-compact"
import { jobRefresh } from "@/runtime/rune/jobs"
import { sessionEvents } from "@/runtime/server/sync-session-compact"
import { captureSessionOwnership } from "@/session/session-ownership"

export function RuneJobs() {
  const owner = captureSessionOwnership()
  if (!owner) return null
  const [jobs, setJobs] = createSignal<JobSubagent[]>([])
  const [failed, setFailed] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const sessionID = owner.sessionID
  const options = { signal: owner.runtime.signal }
  const api = owner.client.experimental.job
  const refresh = jobRefresh(
    () => api.list({ sessionID, kind: "subagent" }, options),
    (rows) => {
      if (!owner.current()) return
      setFailed(false)
      setJobs(rows.filter((row): row is JobSubagent => row.kind === "subagent" && row.sessionID === sessionID))
    },
    () => setFailed(true),
  )
  const unsubscribe = sessionEvents.listen((event) => {
    if (event.type === "server.connected" || event.type === "experimental.job.updated") refresh.refresh()
  })
  onCleanup(() => {
    unsubscribe()
    refresh.close()
  })
  refresh.refresh()

  const act = (job: JobSubagent, stop: boolean) => {
    if (busy() || !owner.current()) return
    setBusy(true)
    const action = stop
      ? api.cancel({ id: job.id }, options).then(refresh.refresh)
      : owner.client.session.get({ sessionID: job.childSessionID }, options).then((session) => {
          if (owner.current() && session.parentID === sessionID) return openRecentSession(session)
        })
    void action.catch(() => setFailed(true)).finally(() => setBusy(false))
  }

  return (
    <Show when={jobs().length || failed()}>
      <Popover
        placement="bottom-end"
        title="Child Jobs"
        triggerAs="button"
        triggerProps={{ type: "button", class: "rounded-full border px-2 py-1 text-xs" }}
        trigger={"Jobs · " + jobs().length}
      >
        <Show when={failed()}>
          <button type="button" onClick={refresh.refresh}>
            Jobs unavailable · Retry
          </button>
        </Show>
        <For each={jobs()}>
          {(job) => (
            <div class="flex max-w-80 gap-2 p-2 text-xs">
              <button type="button" class="truncate" disabled={busy()} onClick={() => act(job, false)}>
                {job.title || job.description} · {job.status}
              </button>
              <Show when={job.status === "running"}>
                <button type="button" disabled={busy()} onClick={() => act(job, true)}>
                  Stop
                </button>
              </Show>
            </div>
          )}
        </For>
      </Popover>
    </Show>
  )
}
