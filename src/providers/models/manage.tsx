import { Button } from "@opencode/ui/button"
import { useDialog, useDialogLayer } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup, type DialogProps } from "@opencode/ui/dialog"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { useFilteredList } from "@opencode/ui/hooks"
import { createEffect, createMemo, For, onCleanup, Show, type Component } from "solid-js"
import { createStore } from "solid-js/store"
import "@/settings/settings.css"
import type { ModelSelectorState } from "@/providers/models/selection"
import { compareProviders } from "@/providers/catalog/order"
import { useLanguage } from "@/runtime/i18n/language"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import type { ConnectionOwner } from "@/providers/connect/owner"
import { consoleModelGroup, ProviderModelSections } from "@/providers/models/provider-group"

type ModelItem = ReturnType<ModelSelectorState["list"]>[number]
type ManagedModels = Pick<ModelSelectorState, "list" | "visible" | "setVisibility" | "setProviderVisibility">

export const DialogManageModels: Component<{
  model: ManagedModels
  connection?: ConnectionOwner
  onCloseAutoFocus?: DialogProps["onCloseAutoFocus"]
}> = (props) => {
  const language = useLanguage()
  const [store, setStore] = createStore({ collapsed: {} as Record<string, boolean>, opening: false, openFailed: false })
  const dialog = useDialog()
  const layer = useDialogLayer()
  const connection = props.connection
  let childAttempt = 0
  let child: { id: string; lifetime: AbortController } | undefined

  const closeChild = () => {
    child?.lifetime.abort()
    if (child) dialog.close(child.id)
  }
  if (connection && layer) {
    const retire = () => {
      closeChild()
      dialog.close(layer.id)
    }
    const abort = () => retire()
    connection.signal.addEventListener("abort", abort, { once: true })
    createEffect(() => {
      if (layer.closing()) closeChild()
      else if (connection.signal.aborted || !connection.current()) retire()
    })
    onCleanup(() => {
      connection.signal.removeEventListener("abort", abort)
      closeChild()
    })
  }

  const openConnect = async (opener: HTMLButtonElement) => {
    if (!connection || !layer || !connection.current() || connection.signal.aborted || layer.closing() || child) return
    if (dialog.active?.id !== layer.id) return
    const pending = { id: `${layer.id}:connect:${++childAttempt}`, lifetime: new AbortController() }
    child = pending
    const current = () =>
      !pending.lifetime.signal.aborted &&
      !layer.closing() &&
      dialog.active?.id === layer.id &&
      connection.current() &&
      !connection.signal.aborted
    setStore({ opening: true, openFailed: false })
    try {
      const { DialogConnectProvider } = await import("@/providers/connect/dialog")
      if (!current() || !opener.isConnected) {
        if (child === pending) child = undefined
        return
      }
      opener.focus({ preventScroll: true })
      await dialog.push(
        () => (
          <DialogConnectProvider
            owner={connection}
            done={() => dialog.dismiss(pending.id)}
            selected={() => {
              if (dialog.active?.id !== pending.id) return
              dialog.close(pending.id)
              dialog.close(layer.id)
            }}
          />
        ),
        () => {
          pending.lifetime.abort()
          if (child === pending) child = undefined
        },
        pending.id,
        pending.lifetime.signal,
      )
    } catch {
      if (current()) setStore("openFailed", true)
      if (child === pending) child = undefined
    } finally {
      if (!layer.closing() && connection.current() && !connection.signal.aborted) setStore("opening", false)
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
              aria-disabled={store.opening}
              aria-busy={store.opening}
              onClick={(event: MouseEvent & { currentTarget: HTMLButtonElement }) =>
                void openConnect(event.currentTarget)
              }
            >
              {language.t("provider.connect.title")}
            </Button>
          </Show>
          <Show when={store.openFailed}>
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
