import { For, Show, onMount, createEffect, on, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import type { PlatformDeploymentState, PlatformDeploymentUpgrade, PlatformDeploymentLog } from "@cybros/agent"
import type { ManagementClient } from "./client"
import { FieldRow, TextField } from "./fields"
import { Schema } from "effect"
import { SettingsPanelHeader, SettingsSection } from "@/settings/section"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { RequestError } from "../nexus/controller"

const Pending = Schema.Struct({
  key: Schema.NonEmptyString,
  body: Schema.Struct({
    candidate: Schema.Struct({
      release: Schema.NonEmptyString,
      images: Schema.Array(Schema.Struct({ name: Schema.String, reference: Schema.String })),
    }),
    backup: Schema.Boolean,
  }),
})

type Pending = typeof Pending.Type

export function Updates(props: { client: ManagementClient }) {
  const c = props.client
  const storageKey = "7777.nexus.deployment." + JSON.stringify((JSON.parse(c.scope() ?? "[]") as string[]).slice(0, 2))

  const [s, set] = createStore({
    deployment: null as PlatformDeploymentState | null,
    tag: "",
    backup: true,
    key: crypto.randomUUID(),
    operation: null as PlatformDeploymentUpgrade | null,
    log: "",
    cursor: null as string | null,
    progressError: "",
    accessDenied: false,
    pending: readPending(storageKey),
  })

  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const refused = (error: unknown): never => {
    if (!disposed && error instanceof RequestError && (error.status === 401 || error.status === 403))
      set({ accessDenied: true, progressError: error.message })

    throw error
  }

  const confirm = (operation: PlatformDeploymentUpgrade | null | undefined) => {
    if (operation && operation.idempotency_key === s.pending?.key) {
      savePending(storageKey, null)
      set("pending", null)
    }
  }

  const adopt = (operation: PlatformDeploymentUpgrade | null | undefined) => {
    set("operation", operation ?? null)
    confirm(operation)
  }

  const refresh = async () => {
    const key = s.pending?.key
    const deployment = await c.platform<PlatformDeploymentState>({ action: "deployment.get" }).catch(refused)

    if (disposed || key !== s.pending?.key) return
    const operation = deployment.active_operation ?? deployment.last_operation

    if (operation?.id !== s.operation?.id) set({ log: "", cursor: null })
    set({ deployment, accessDenied: false, progressError: "" })
    confirm(deployment.last_operation)
    adopt(operation)
  }

  const install = async (pending: Pending) => {
    savePending(storageKey, pending)
    set("pending", pending)

    const result = await c
      .platform<PlatformDeploymentUpgrade>({ action: "deployment.upgrade", ...pending.body, key: pending.key })
      .catch((error: unknown) => {
        if (error instanceof RequestError && error.status >= 400 && error.status < 500) {
          savePending(storageKey, null)
          set("pending", null)
        }

        return refused(error)
      })

    adopt(result)
    set({ log: "", cursor: null })
    await progress()
    await refresh()
  }

  let reading = false

  const progress = async () => {
    if (!s.operation || reading) return
    const id = s.operation.id
    reading = true

    try {
      const log = await c
        .platform<PlatformDeploymentLog>({
          action: "deployment.log",
          id,
          cursor: s.cursor ?? undefined,
        })
        .catch(refused)

      if (disposed || s.operation?.id !== id) return
      adopt(log.operation)
      set({
        log: (s.log + log.entries.map((row) => row.text ?? "").join("\n")).slice(-131072),
        cursor: log.next_cursor,
        progressError: "",
      })
    } finally {
      reading = false
    }
  }

  onMount(() => void c.perform(refresh))
  createEffect(
    on([() => s.pending?.key, () => s.operation?.id, () => s.accessDenied], ([key, id, denied]) => {
      if (denied || (!key && !id)) return
      let active = true
      let timer: ReturnType<typeof setTimeout> | undefined

      const poll = async () => {
        if (!active || (!s.pending && s.operation?.completed_at)) return

        if (!c.state.busy) {
          const state = s.pending ? refresh() : Promise.resolve()

          await state
            .then(() => {
              if (active && s.operation && !s.operation.completed_at) return progress()
            })
            .catch((error: unknown) => {
              if (active) set("progressError", error instanceof Error ? error.message : String(error))
            })
        }

        if (active && (s.pending || (s.operation && !s.operation.completed_at)))
          timer = setTimeout(() => void poll(), 2000)
      }

      timer = setTimeout(() => void poll(), 1000)
      onCleanup(() => {
        active = false
        clearTimeout(timer)
      })
    }),
  )

  return (
    <section>
      <SettingsPanelHeader title="Updates">
        <Button variant="ghost-muted" disabled={c.state.busy} onClick={() => void c.perform(refresh)}>
          Refresh deployment
        </Button>
      </SettingsPanelHeader>
      <SettingsList variant="catalog">
        <SettingsRow
          icon={<Icon name="outline-list-changelog" />}
          title={<h3>OpenCode host</h3>}
          description={
            <p>
              Use the desktop application's update control, or run <code>opencode upgrade</code> on the host. Restart
              the service after upgrading when the host asks you to.
            </p>
          }
        />
      </SettingsList>
      <SettingsSection title="Nexus deployment">
        <Show when={s.pending}>
          {(pending) => (
            <div role="status">
              <p>
                The installation request is unconfirmed. Waiting for its receipt. You can also retry the same checked
                request.
              </p>
              <Button
                disabled={c.state.busy || s.accessDenied}
                onClick={() => void c.perform(() => install(pending()))}
              >
                Retry checked installation
              </Button>
            </div>
          )}
        </Show>
        <Show when={s.deployment}>
          {(deployment) => (
            <>
              <p>Installed: {deployment().installed?.release ?? "Unknown"}</p>
              <Show
                when={deployment().supported}
                fallback={<p>This deployment is managed externally. Update it with its deployment administrator.</p>}
              >
                <form
                  onSubmit={(event) => {
                    event.preventDefault()
                    void c.perform(async () => {
                      set(
                        "deployment",
                        await c
                          .platform<PlatformDeploymentState>({
                            action: "deployment.release.check",
                            tag: s.tag || undefined,
                            backup: s.backup,
                          })
                          .catch(refused),
                      )
                      set("key", crypto.randomUUID())
                    })
                  }}
                >
                  <TextField
                    label="Release tag (optional)"
                    disabled={!!s.pending || !!deployment().active_operation}
                    value={s.tag}
                    onInput={(e) => set("tag", e.currentTarget.value)}
                  />
                  <FieldRow label="Back up the database">
                    <input
                      type="checkbox"
                      disabled={!!s.pending || !!deployment().active_operation}
                      checked={s.backup}
                      onChange={(e) => set("backup", e.currentTarget.checked)}
                    />
                  </FieldRow>
                  <div class="nexus-actions">
                    <Button
                      type="submit"
                      disabled={c.state.busy || s.accessDenied || !!s.pending || !!deployment().active_operation}
                    >
                      Check release and requirements
                    </Button>
                  </div>
                </form>
                <Show when={deployment().candidate}>{(candidate) => <p>Candidate: {candidate().release}</p>}</Show>
                <For each={deployment().preflight?.checks}>
                  {(check) => (
                    <p>
                      {check.name}: {check.status} · {check.message}
                      <Show when={check.next_step}>
                        <small>{check.next_step}</small>
                      </Show>
                    </p>
                  )}
                </For>
                <Show
                  when={
                    deployment().candidate &&
                    deployment().preflight?.ready &&
                    deployment().preflight?.backup === s.backup &&
                    !deployment().active_operation &&
                    !s.pending
                  }
                >
                  <details>
                    <summary>Install checked release</summary>
                    <p>
                      Nexus may be unavailable while this deployment is upgraded. The candidate shown above and its
                      image references will be submitted once with a reusable operation key.
                    </p>
                    <Button
                      disabled={c.state.busy || s.accessDenied}
                      onClick={() =>
                        void c.perform(async () => {
                          const candidate = deployment().candidate!

                          await install({
                            key: s.key,
                            body: {
                              candidate: {
                                release: candidate.release,
                                images: candidate.images.map((image) => ({
                                  name: image.name,
                                  reference: image.reference,
                                })),
                              },
                              backup: s.backup,
                            },
                          })
                        })
                      }
                    >
                      Confirm installation
                    </Button>
                  </details>
                </Show>
              </Show>
            </>
          )}
        </Show>
        <Show when={s.progressError}>
          <p role="alert">{s.progressError}</p>
        </Show>
        <Show when={s.operation}>
          {(operation) => (
            <div>
              <h3>
                {operation().target.release} · {operation().status}
              </h3>
              <p>{operation().phase}</p>
              <Show when={operation().error}>
                <p class="nexus-error">{operation().error?.message}</p>
              </Show>
              <Show when={operation().recovery}>
                <p>{operation().recovery}</p>
              </Show>
              <Button disabled={c.state.busy || s.accessDenied} onClick={() => void c.perform(progress)}>
                Read progress
              </Button>
              <pre>{s.log}</pre>
            </div>
          )}
        </Show>
      </SettingsSection>
    </section>
  )
}

function readPending(key: string): Pending | null {
  try {
    const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(Pending))(sessionStorage.getItem(key) ?? "null")

    return decoded._tag === "Some" ? decoded.value : null
  } catch {
    return null
  }
}

function savePending(key: string, pending: Pending | null) {
  try {
    if (pending) sessionStorage.setItem(key, JSON.stringify(pending))

    if (!pending) sessionStorage.removeItem(key)
  } catch {
    // The request remains available in memory when tab storage is unavailable.
  }
}
