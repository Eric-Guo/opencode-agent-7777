import { Button } from "@opencode/ui/button"
import { useDialog, useDialogLayer } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup, type DialogProps } from "@opencode/ui/dialog"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { useFilteredList } from "@opencode/ui/hooks"
import { abort } from "@opencode/util/abort"
import { createComputed, createMemo, For, onCleanup, Show, type Component } from "solid-js"
import { createStore } from "solid-js/store"
import "@/settings/settings.css"
import "./manage.css"
import type { ModelSelectorState } from "@/providers/models/selection"
import { compareProviders } from "@/providers/catalog/order"
import { useLanguage } from "@/runtime/i18n/language"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import type { ConnectionOwner } from "@/providers/connect/owner"
import { openScopedDialog } from "@/shell/commands/scoped-dialog"
import { consoleModelGroup, ProviderModelSections } from "@/providers/models/provider-group"

type ModelItem = ReturnType<ModelSelectorState["list"]>[number]
type ManagedModels = Pick<ModelSelectorState, "list" | "visible" | "setVisibility" | "setProviderVisibility">

export const DialogManageModels: Component<{
  model: ManagedModels
  connection?: ConnectionOwner
  onCloseAutoFocus?: DialogProps["onCloseAutoFocus"]
}> = (props) => {
  const language = useLanguage()
  const [store, setStore] = createStore({
    collapsed: {} as Record<string, boolean>,
    connect: "idle" as "idle" | "opening" | "failed",
  })
  const dialog = useDialog()
  const layer = useDialogLayer()
  const connection = props.connection
  const lifetime = new AbortController()
  createComputed(() => {
    if (dialog.closing) abort(lifetime)
  })
  onCleanup(() => abort(lifetime))

  const openConnect = async (opener: HTMLButtonElement) => {
    if (!connection || !layer || store.connect === "opening") return
    const signal = AbortSignal.any([lifetime.signal, connection.signal])
    const current = () => !signal.aborted && connection.current() && dialog.active?.id === layer.id
    if (!current()) return
    setStore("connect", "opening")
    try {
      const { DialogConnectProvider } = await import("@/providers/connect/dialog")
      if (!current() || !opener.isConnected) return
      opener.focus({ preventScroll: true })
      await openScopedDialog(dialog, {
        mode: "push",
        signal,
        render: (child) => (
          <DialogConnectProvider
            owner={connection}
            done={child.dismiss}
            selected={() => {
              if (!child.active()) return
              child.close()
              dialog.close(layer.id)
            }}
          />
        ),
      })
    } catch {
      if (current()) setStore("connect", "failed")
    } finally {
      if (!signal.aborted) setStore("connect", (state) => (state === "opening" ? "idle" : state))
    }
  }

  const providerList = (providerID: string) => props.model.list().filter((x) => x.provider.id === providerID)
  const providerVisible = (providerID: string) =>
    providerList(providerID).every((x) => props.model.visible({ modelID: x.id, providerID: x.provider.id }))
  const setProviderVisibility = (providerID: string, checked: boolean) => {
    props.model.setProviderVisibility(providerID, checked)
  }
  const setModelVisibility = (item: ModelItem, checked: boolean) => {
    props.model.setVisibility({ modelID: item.id, providerID: item.provider.id }, checked)
  }
  const list = useFilteredList<ModelItem>({
    items: () => props.model.list(),
    key: (x) => `${x.provider.id}:${x.id}`,
    filterKeys: ["provider.name", "name", "id"],
    sortBy: (a, b) => a.name.localeCompare(b.name),
    groupBy: (x) => x.provider.id,
    sortGroupsBy: (a, b) => compareProviders(a.items[0].provider, b.items[0].provider),
  })
  const managed = createMemo(() => consoleModelGroup(props.model.list()))
  const searching = () => list.filter().length > 0
  const expanded = (key: string) => searching() || !store.collapsed[key]

  function ModelRows(input: { items: ModelItem[] }) {
    return (
      <SettingsList variant="catalog">
        <For each={input.items}>
          {(item) => (
            <SettingsRow title={item.name} description="">
              <div>
                <Switch
                  checked={props.model.visible({ modelID: item.id, providerID: item.provider.id })}
                  onChange={(checked) => setModelVisibility(item, checked)}
                  hideLabel
                >
                  {item.name}
                </Switch>
              </div>
            </SettingsRow>
          )}
        </For>
      </SettingsList>
    )
  }

  return (
    <Dialog
      size="large"
      variant="settings"
      onCloseAutoFocus={props.onCloseAutoFocus}
      class="oc-agent-models-dialog settings-manage-models-dialog"
      containerClass="max-w-[calc(100vw-32px)] max-h-[calc(100dvh-48px)]"
    >
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("dialog.model.manage")}
          description={language.t("dialog.model.manage.description")}
        />
      </DialogHeader>
      <DialogBody class="flex min-h-0 flex-1 flex-col">
        <div class="flex flex-wrap items-center gap-2 px-4 pt-px pb-3">
          <TextInput
            type="search"
            appearance="base"
            class="min-w-32 flex-1 self-stretch"
            value={list.filter()}
            onInput={(event) => list.onInput(event.currentTarget.value)}
            placeholder={language.t("dialog.model.search.placeholder")}
            spellcheck={false}
            autocorrect="off"
            autocomplete="off"
            autocapitalize="off"
            autofocus
            aria-label={language.t("dialog.model.search.placeholder")}
            showClearButton={!!list.filter()}
            clearIcon="circle-xmark"
            onClearClick={() => list.clear()}
          />
          <Show when={connection && !connection.signal.aborted && connection.current()}>
            <Button
              variant="neutral"
              aria-disabled={store.connect === "opening"}
              aria-busy={store.connect === "opening"}
              onClick={(event: MouseEvent & { currentTarget: HTMLButtonElement }) =>
                void openConnect(event.currentTarget)
              }
            >
              {language.t("provider.connect.title")}
            </Button>
          </Show>
          <Show when={store.connect === "failed"}>
            <p role="alert" class="w-full text-[13px] text-v2-state-fg-danger">
              {language.t("provider.connect.loadFailed")}
            </p>
          </Show>
        </div>
        <div data-slot="manage-models-scroll" class="relative min-h-0 flex-1">
          <div class="settings-panel settings-models h-full px-4 pt-1 pb-4">
            <Show
              when={!list.grouped.loading}
              fallback={
                <div class="settings-models-status">
                  {language.t("common.loading")}
                  {language.t("common.loading.ellipsis")}
                </div>
              }
            >
              <Show
                when={list.flat().length > 0}
                fallback={
                  <div class="settings-models-status">
                    <span>{language.t("dialog.model.empty")}</span>
                    <Show when={list.filter()}>
                      <span class="settings-models-status-filter">&quot;{list.filter()}&quot;</span>
                    </Show>
                  </div>
                }
              >
                <ProviderModelSections
                  groups={list.grouped.latest}
                  managed={managed()}
                  expanded={expanded}
                  disabled={searching()}
                  onExpandedChange={(key, value) => setStore("collapsed", key, !value)}
                  action={(group) => (
                    <Switch
                      class="me-6"
                      checked={providerVisible(group.category)}
                      onChange={(checked) => setProviderVisibility(group.category, checked)}
                      hideLabel
                    >
                      {language.t("dialog.model.manage.provider.toggle", { provider: group.items[0].provider.name })}
                    </Switch>
                  )}
                  rows={(items) => <ModelRows items={items} />}
                />
              </Show>
            </Show>
          </div>
        </div>
      </DialogBody>
    </Dialog>
  )
}
