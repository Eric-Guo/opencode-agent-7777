import type { IntegrationInfo } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { useDialog, useDialogLayer } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { SearchList } from "@opencode/ui/search-list"
import { TextInput } from "@opencode/ui/text-input"
import { createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js"
import { compareProviders, popularProviders } from "@/providers/catalog/order"
import { ProviderModelIcon } from "@/providers/models/provider-group"
import { useLanguage } from "@/runtime/i18n/language"
import { ProviderAccounts } from "./accounts"
import { OAuthAuthorization, SecretInput } from "./authorization"
import { ConnectedModels } from "./connected-models"
import { createProviderConnectionController } from "./controller"
import { ConnectionForm } from "./form"
import type { ConnectionOwner } from "./owner"
import type { ProviderConnectionController } from "./types"

export function DialogConnectProvider(props: { owner: ConnectionOwner; done: () => void; selected: () => void }) {
  const language = useLanguage()
  const dialog = useDialog()
  const layer = useDialogLayer()
  const connection = createProviderConnectionController(props.owner)
  const view = createMemo(connection.view)
  const controller = { ...connection, view }
  const [query, setQuery] = createSignal("")
  const live = () => !dialog.closing && props.owner.current() && !props.owner.signal.aborted
  let step: HTMLDivElement | undefined

  createEffect(() => {
    if (!live()) controller.dispose()
  })
  onCleanup(() => controller.dispose())

  createEffect(() => {
    const screen = view().screen
    if (!live() || screen === "retired") return
    const frame = requestAnimationFrame(() => {
      if (!live() || dialog.active?.id !== layer?.id || !step?.isConnected) return
      const focused = document.activeElement
      if (focused instanceof HTMLElement && step.contains(focused) && focused !== step) return
      const target = step.querySelector<HTMLElement>("[autofocus]") ?? step
      target.focus({ preventScroll: true })
    })
    onCleanup(() => cancelAnimationFrame(frame))
  })

  return (
    <Dialog
      size="large"
      fit={view().screen !== "picker"}
      containerClass="max-w-[calc(100vw-32px)] max-h-[calc(100dvh-48px)]"
    >
      <DialogHeader>
        <DialogTitleGroup title={language.t("provider.connect.title")} />
      </DialogHeader>
      <DialogBody class="flex min-h-0 flex-1 flex-col px-4 pb-4">
        <Show when={live()}>
          <div
            ref={step}
            tabIndex={-1}
            class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-1 text-[13px] leading-5 text-v2-text-text-muted outline-none"
          >
            <Show when={view().screen !== "picker"}>
              <div class="flex shrink-0 items-center gap-2">
                <Button
                  variant="ghost"
                  icon="arrow-left"
                  onClick={() => {
                    if (view().accountAction) controller.cancelAccountAction()
                    else controller.back()
                  }}
                >
                  {language.t("provider.connect.back")}
                </Button>
                <Show when={view().integration}>
                  {(integration) => (
                    <h2 class="flex min-w-0 items-center gap-2 font-medium text-v2-text-text-base">
                      <ProviderModelIcon provider={integration()} class="shrink-0" />
                      <span class="truncate">{integration().name}</span>
                    </h2>
                  )}
                </Show>
              </div>
            </Show>
            <Show when={view().screen !== "detail-error" && view().issue}>
              {(issue) => (
                <div role="alert" class="text-v2-state-fg-danger">
                  {language.t(`provider.connect.issue.${issue()}`)}
                </div>
              )}
            </Show>
            <Switch>
              <Match when={view().screen === "picker"}>
                <ProviderPicker controller={controller} query={query()} setQuery={setQuery} />
              </Match>
              <Match when={view().screen === "loading"}>
                <p role="status">{language.t("provider.connect.loading")}</p>
              </Match>
              <Match when={view().screen === "detail-error"}>
                <p role="alert">{language.t("provider.connect.detailFailed")}</p>
              </Match>
              <Match when={view().screen === "accounts"}>
                <ProviderAccounts controller={controller} />
              </Match>
              <Match when={view().screen === "methods"}>
                <h3 class="font-medium text-v2-text-text-base">{language.t("provider.connect.method")}</h3>
                <Show when={view().methods.length} fallback={<p>{language.t("provider.connect.method.empty")}</p>}>
                  <div class="flex flex-col gap-1">
                    <For each={view().methods}>
                      {(method, index) => (
                        <Button
                          variant="ghost"
                          class="h-auto min-h-8 !justify-start !whitespace-normal text-start"
                          disabled={view().busy}
                          onClick={() => controller.chooseMethod(index())}
                        >
                          {method.label ?? language.t("provider.connect.key")}
                        </Button>
                      )}
                    </For>
                  </div>
                </Show>
              </Match>
              <Match when={view().screen === "form"}>
                <ConnectionForm controller={controller} />
              </Match>
              <Match when={view().screen === "key"}>
                <SecretInput
                  apiKey
                  label="provider.connect.key"
                  busy={view().busy}
                  issue={!!view().issue}
                  submit={controller.submitKey}
                />
              </Match>
              <Match when={view().screen === "starting"}>
                <p role="status">{language.t("provider.connect.working")}</p>
              </Match>
              <Match when={view().screen === "oauth"}>
                <OAuthAuthorization controller={controller} />
              </Match>
              <Match when={view().screen === "command"}>
                <p role="status">{language.t("provider.connect.command")}</p>
                <Show when={view().commandOutput}>
                  <pre class="max-h-52 overflow-y-auto whitespace-pre-wrap break-all">{view().commandOutput}</pre>
                </Show>
              </Match>
              <Match when={view().screen === "models"}>
                <ConnectedModels
                  models={view().candidates}
                  busy={view().busy}
                  select={(model) => {
                    if (live() && controller.selectModel(model)) props.selected()
                  }}
                  refresh={controller.refreshModels}
                  done={props.done}
                />
              </Match>
            </Switch>
            <Show when={view().canRetry}>
              <div class="flex shrink-0 justify-end">
                <Button variant="neutral" disabled={view().busy} onClick={controller.retry}>
                  {language.t("provider.connect.retry")}
                </Button>
              </div>
            </Show>
          </div>
        </Show>
      </DialogBody>
    </Dialog>
  )
}

type ProviderSection = "connected" | "popular" | "services"
function providerSection(provider: IntegrationInfo): ProviderSection {
  if (provider.connections.length > 0) return "connected"
  return popularProviders.includes(provider.id) ? "popular" : "services"
}

function ProviderPicker(props: {
  controller: ProviderConnectionController
  query: string
  setQuery: (value: string) => void
}) {
  const language = useLanguage()
  const view = props.controller.view
  const rows = createMemo(() => {
    const query = props.query.trim().toLowerCase()
    const rank = { connected: 0, popular: 1, services: 2 }
    return view()
      .integrations.filter((provider) => !query || `${provider.name} ${provider.id}`.toLowerCase().includes(query))
      .sort((a, b) => rank[providerSection(a)] - rank[providerSection(b)] || compareProviders(a, b))
  })

  return (
    <>
      <p>{language.t("provider.connect.description")}</p>
      <SearchList
        class="min-h-0"
        query={props.query}
        onQuery={props.setQuery}
        items={view().discovery === "ready" ? rows() : []}
        key={(provider) => provider.id}
        section={providerSection}
        header={(provider) => language.t(`provider.connect.group.${providerSection(provider)}`)}
        placeholder={language.t("provider.connect.search")}
        onSelect={(provider) => props.controller.open(provider.id)}
        field={(field) => (
          <TextInput
            {...field}
            type="search"
            autofocus
            class="!w-full"
            value={props.query}
            aria-label={language.t("provider.connect.search")}
            placeholder={language.t("provider.connect.search")}
            leadingIcon={<Icon name="magnifying-glass" size="small" />}
            autocomplete="off"
            spellcheck={false}
          />
        )}
        empty={
          <Switch>
            <Match when={view().discovery === "loading"}>
              <span role="status">{language.t("provider.connect.loading")}</span>
            </Match>
            <Match when={view().discovery === "failed"}>
              <span role="alert">{language.t("provider.connect.discoveryFailed")}</span>
            </Match>
            <Match when={true}>{language.t("provider.connect.empty")}</Match>
          </Switch>
        }
      >
        {(provider, row) => (
          <button {...row} type="button" tabIndex={-1} aria-label={provider().name} class="!justify-start">
            <ProviderModelIcon provider={provider()} class="shrink-0" />
            <span class="min-w-0 truncate">{provider().name}</span>
          </button>
        )}
      </SearchList>
      <Show when={view().discovery === "failed" && !view().canRetry}>
        <div class="flex shrink-0 justify-end">
          <Button variant="neutral" onClick={props.controller.discover}>
            {language.t("provider.connect.retry")}
          </Button>
        </div>
      </Show>
    </>
  )
}
