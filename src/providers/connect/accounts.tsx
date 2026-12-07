import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { useDialog, useDialogLayer } from "@opencode/ui/context/dialog"
import { TextInput } from "@opencode/ui/text-input"
import { createSignal, createUniqueId, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { AccountAction, ProviderConnectionController } from "./types"

export function ProviderAccounts(props: { controller: ProviderConnectionController }) {
  const language = useLanguage()
  const view = props.controller.view
  const actions = ["activate", "rename", "remove"] as const
  return (
    <div class="flex flex-col gap-4">
      <Show
        when={view().accountAction}
        keyed
        fallback={
          <>
            <Show when={view().accounts.length}>
              <section aria-label={language.t("provider.connect.accounts")} class="flex flex-col gap-2">
                <h3 class="font-medium text-v2-text-text-base">{language.t("provider.connect.accounts")}</h3>
                <ul class="divide-y divide-v2-border-border-muted">
                  <For each={view().accounts}>
                    {(account) => (
                      <li class="flex flex-wrap items-center justify-between gap-2 py-2">
                        <div class="flex min-w-0 flex-wrap items-center gap-2">
                          <span class="break-all text-v2-text-text-base">{account.label}</span>
                          <Show when={view().activeID === account.id}>
                            <Badge>{language.t("provider.connect.accounts.active")}</Badge>
                          </Show>
                          <Show when={account.status}>
                            <Badge>{language.t("provider.connect.accounts.needsAuth")}</Badge>
                          </Show>
                        </div>
                        <div class="flex flex-wrap gap-1">
                          <For each={actions}>
                            {(action) => (
                              <Show when={action !== "activate" || view().activeID !== account.id}>
                                <Button
                                  variant="ghost"
                                  disabled={view().busy}
                                  onClick={() => props.controller.beginAccountAction(action, account.id)}
                                >
                                  {language.t(`provider.connect.accounts.${action}`)}
                                </Button>
                              </Show>
                            )}
                          </For>
                        </div>
                      </li>
                    )}
                  </For>
                </ul>
              </section>
            </Show>
            <Show when={view().environment.length}>
              <section aria-label={language.t("provider.connect.environment")} class="flex flex-col gap-2">
                <h3 class="font-medium text-v2-text-text-base">{language.t("provider.connect.environment")}</h3>
                <p>{language.t("provider.connect.environment.description")}</p>
                <ul class="divide-y divide-v2-border-border-muted">
                  <For each={view().environment}>
                    {(entry) => (
                      <li class="flex flex-wrap items-center justify-between gap-2 py-2">
                        <code class="break-all">{entry.name}</code>
                        <Badge>
                          {language.t(
                            entry.status
                              ? "provider.connect.accounts.needsAuth"
                              : view().integration?.connections.some(
                                    (item) => item.type === "env" && item.name === entry.name,
                                  )
                                ? "provider.connect.environment.configured"
                                : "provider.connect.environment.missing",
                          )}
                        </Badge>
                      </li>
                    )}
                  </For>
                </ul>
              </section>
            </Show>
            <Show when={view().methods.length}>
              <div class="flex justify-end">
                <Button variant="neutral" onClick={props.controller.addAccount} disabled={view().busy}>
                  {language.t("provider.connect.accounts.add")}
                </Button>
              </div>
            </Show>
          </>
        }
      >
        {(action) => (
          <ConfirmAccountAction
            action={action}
            provider={view().integration?.name ?? ""}
            busy={view().busy}
            confirm={props.controller.confirmAccountAction}
            cancel={props.controller.cancelAccountAction}
          />
        )}
      </Show>
    </div>
  )
}

function ConfirmAccountAction(props: {
  action: AccountAction
  provider: string
  busy: boolean
  confirm: (label?: string) => void
  cancel: () => void
}) {
  const language = useLanguage()
  const id = createUniqueId()
  const dialog = useDialog()
  const layer = useDialogLayer()
  const focus = (element: HTMLElement) => {
    queueMicrotask(() => {
      if (element.isConnected && dialog.active?.id === layer?.id) element.focus({ preventScroll: true })
    })
  }
  const [label, setLabel] = createSignal(props.action.account.label)
  return (
    <form
      aria-labelledby={id}
      data-owns-escape
      class="flex flex-col gap-3"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || props.busy) return
        event.preventDefault()
        event.stopPropagation()
        props.cancel()
      }}
      onSubmit={(event) => {
        event.preventDefault()
        if (!props.busy) props.confirm(props.action.kind === "rename" ? label().trim() : undefined)
      }}
    >
      <h3 id={id} class="font-medium text-v2-text-text-base">
        {language.t(
          props.action.kind === "remove" && props.action.last
            ? "provider.connect.accounts.remove.last"
            : `provider.connect.accounts.${props.action.kind}.confirm`,
          { account: props.action.account.label, provider: props.provider },
        )}
      </h3>
      <p>{language.t("provider.connect.accounts.scope")}</p>
      <Show when={props.action.kind === "remove"}>
        <p>{language.t("provider.connect.accounts.fallback")}</p>
      </Show>
      <Show when={props.action.kind === "rename"}>
        <label for={`${id}-name`}>{language.t("provider.connect.accounts.name")}</label>
        <TextInput
          ref={focus}
          id={`${id}-name`}
          class="!w-full"
          value={label()}
          disabled={props.busy}
          onInput={(event) => setLabel(event.currentTarget.value)}
        />
      </Show>
      <div class="flex flex-wrap justify-end gap-2">
        <Button
          ref={(button: HTMLButtonElement) => {
            if (props.action.kind !== "rename") focus(button)
          }}
          type="button"
          variant="ghost"
          disabled={props.busy}
          onClick={props.cancel}
        >
          {language.t("provider.connect.cancel")}
        </Button>
        <Button
          type="submit"
          variant="submit"
          disabled={props.busy || (props.action.kind === "rename" && !label().trim())}
        >
          {language.t(`provider.connect.accounts.${props.action.kind}`)}
        </Button>
      </div>
    </form>
  )
}
