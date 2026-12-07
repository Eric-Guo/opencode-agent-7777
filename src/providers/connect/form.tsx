import { Show } from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import type { ModelProvider, PlatformAuthorizationSession } from "@cybros/agent"
import type { ManagementClient } from "../../management/client"
import { FieldRow } from "../../management/fields"

export function ProviderConnectionForm(props: {
  client: ManagementClient
  provider: ModelProvider
  refresh: () => Promise<void>
}) {
  const c = props.client
  const id = props.provider.id
  const [s, set] = createStore({ key: "", session: null as PlatformAuthorizationSession | null, confirming: false })
  const apiKey = () => props.provider.credentials === "api_key"
  const device = () => props.provider.credentials === "oauth_tokens" && id === "codex_subscription"

  return (
    <>
      <Show when={apiKey()}>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            const key = s.key.trim()
            if (!key || c.state.busy) return
            set("key", "")
            void c.perform(async () => {
              await c.platform({ action: "provider.key.install", id, api_key: key })
              await props.refresh()
            })
          }}
        >
          <FieldRow label="API key">
            <input
              type="password"
              required
              autocomplete="new-password"
              disabled={c.state.busy}
              value={s.key}
              onInput={(event) => set("key", event.currentTarget.value)}
            />
          </FieldRow>
          <Button type="submit" disabled={c.state.busy || !s.key.trim()}>
            Save API key
          </Button>
        </form>
      </Show>
      <Show when={device()}>
        <Button
          disabled={c.state.busy}
          onClick={() =>
            void c.perform(async () => {
              set(
                "session",
                await c.platform<PlatformAuthorizationSession>({ action: "provider.authorization.start", id }),
              )
            })
          }
        >
          Start provider authorization
        </Button>
        <Show when={s.session}>
          {(session) => (
            <div>
              <p role="status">
                {session().progress} · {session().state}
              </p>
              <Show when={session().verification_uri}>
                {(url) => (
                  <>
                    <a target="_blank" rel="noreferrer" href={url()}>
                      Authorize provider
                    </a>{" "}
                    <strong>{session().user_code}</strong>
                  </>
                )}
              </Show>
              <Button
                disabled={c.state.busy}
                onClick={() =>
                  void c.perform(async () => {
                    set(
                      "session",
                      await c.platform<PlatformAuthorizationSession>({
                        action: "provider.authorization.session",
                        id,
                        session: session().public_id,
                      }),
                    )
                    await props.refresh()
                  })
                }
              >
                Check authorization
              </Button>
            </div>
          )}
        </Show>
      </Show>
      <Show when={(apiKey() || device()) && (props.provider.configured || s.session)}>
        <Show
          when={s.confirming}
          fallback={
            <Button disabled={c.state.busy} onClick={() => set("confirming", true)}>
              {apiKey() ? "Remove API key" : "Clear authorization"}
            </Button>
          }
        >
          <p>Remove the connection for {props.provider.display_name || id} from this Nexus account?</p>
          <div class="nexus-actions">
            <Button
              disabled={c.state.busy}
              onClick={() =>
                void c.perform(async () => {
                  await c.platform({ action: apiKey() ? "provider.key.remove" : "provider.authorization.clear", id })
                  set({ confirming: false, session: null })
                  await props.refresh()
                })
              }
            >
              Confirm removal
            </Button>
            <Button disabled={c.state.busy} onClick={() => set("confirming", false)}>
              Cancel
            </Button>
          </div>
        </Show>
      </Show>
    </>
  )
}
