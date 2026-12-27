import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js"
import { Popover } from "@opencode/ui/popover"
import { Icon } from "@opencode/ui/icon"
import { Switch } from "@opencode/ui/switch"
import { Button } from "@opencode/ui/button"
import { useSettings } from "../settings/model"
import { useLanguage } from "../runtime/i18n/language"
import type { ChatController } from "./controller"
import type { Approval } from "./chat"
import modelConfig from "../providers/models/default-config.json"
import { ProviderModelIcon } from "../providers/provider-icon"

const EMPTY_MODEL_REFRESH_MS = 3000

function ModeControls(p: { chat: ChatController }) {
  const c = p.chat,
    lang = useLanguage()
  // Opening Run settings reads the durable choices again, including edits from another client.
  createEffect(() => {
    void c.loadModes()
  })
  return (
    <Show when={c.modes()}>
      <div class="chat-modes">
        <For each={["code_mode", "subagent"] as const}>
          {(key) => (
            <Switch
              checked={!!c.modes()?.[key] && (key !== "code_mode" || !!c.modes()?.code_mode_available)}
              disabled={
                !c.writable() || c.s.sending || c.s.prepared || (key === "code_mode" && !c.modes()?.code_mode_available)
              }
              onChange={(value) => void c.changeMode(key, value)}
            >
              {lang.t(key === "code_mode" ? "chat.codeMode" : "chat.subagent")}
            </Switch>
          )}
        </For>
        <small>{lang.t("chat.modeHint")}</small>
      </div>
    </Show>
  )
}

export function SendControls(p: {
  chat: ChatController
  onSteer: () => void
  connectProvider: () => void
  bindModel: (choose?: VoidFunction) => void
  restoreFocus: (trigger?: HTMLElement | null) => void
}) {
  const c = p.chat,
    s = c.s,
    lang = useLanguage(),
    settings = useSettings()
  const choices = () => s.choices
  const [open, setOpen] = createSignal<"button" | "command">()
  let model: HTMLSelectElement | undefined
  let trigger: HTMLButtonElement | undefined
  const disabled = () => !c.writable() || s.sending || s.prepared
  const choose = () => {
    if (disabled()) return
    setOpen("command")
    requestAnimationFrame(() => {
      if (open() === "command") model?.focus({ preventScroll: true })
    })
  }
  createEffect(() => p.bindModel(disabled() ? undefined : choose))
  onCleanup(() => p.bindModel())
  const toggle = (shown: boolean) => {
    const command = open() === "command"
    setOpen(shown ? "button" : undefined)
    if (!shown && command) {
      const owner = c.selectionSignal()
      requestAnimationFrame(() => {
        if (!owner.aborted && !open()) p.restoreFocus(trigger)
      })
    }
  }
  createEffect(
    on(open, (shown) => {
      if (!shown) return
      const refresh = () => void c.refreshChoices()?.catch(() => {})
      refresh()
      window.addEventListener("focus", refresh)
      onCleanup(() => window.removeEventListener("focus", refresh))
    }),
  )
  // A Nexus draft has no conversation stream. Check for late catalog publication while the picker is open.
  createEffect(() => {
    if (!open() || !s.connection || s.loadingChoices || choices()?.models.length !== 0) return
    const read = new AbortController()
    const schedule = () =>
      window.setTimeout(async () => {
        // Catalog recovery leaves the current runner and approval controls usable.
        await c.refreshMissingModels(read.signal).catch(() => {})
        if (!read.signal.aborted) timer = schedule()
      }, EMPTY_MODEL_REFRESH_MS)
    let timer = schedule()
    onCleanup(() => {
      read.abort()
      window.clearTimeout(timer)
    })
  })
  const provider = () => (s.model.includes("/") ? s.model.split("/", 1)[0] : undefined)
  const actualModel = () => s.snapshot.turns.findLast((turn) => turn.responseModel)?.responseModel?.actual
  const presence = (value: string) => {
    if (value === "online" || value === "offline" || value === "not_yet_seen") return lang.t(`chat.presence.${value}`)
    return value
  }
  return (
    <div class="chat-row">
      <Popover
        open={!!open()}
        onOpenChange={toggle}
        placement="top-start"
        title={lang.t("chat.tools")}
        triggerAs="button"
        triggerProps={{
          ref: (element) => (trigger = element),
          type: "button",
          "aria-label": lang.t("chat.tools"),
          disabled: disabled(),
          class: "chat-settings-trigger",
        }}
        trigger={
          <>
            <Show when={provider()} fallback={<Icon name="settings-gear" size="small" />}>
              {(id) => <ProviderModelIcon provider={{ id: id() }} />}
            </Show>
            <span>{s.model || lang.t("chat.automatic")}</span>
          </>
        }
      >
        <div class="chat-inspect chat-controls">
          <label>
            {lang.t("chat.model")}
            <select ref={model} value={s.model} onChange={(e) => c.configure({ model: e.currentTarget.value })}>
              <option value="">{lang.t("chat.automatic")}</option>
              <Show when={s.model && !choices()?.models.includes(s.model)}>
                <option value={s.model} selected disabled>
                  {s.model}
                </option>
              </Show>
              <For each={choices()?.models}>
                {(model) => (
                  <option value={model} selected={s.model === model}>
                    {model}
                  </option>
                )}
              </For>
            </select>
          </label>
          <Show when={modelConfig.manageModels}>
            <Button
              type="button"
              onClick={() => {
                setOpen(undefined)
                p.connectProvider()
              }}
            >
              {lang.t("chat.connectProvider")}
            </Button>
          </Show>
          <Show when={actualModel()}>
            {(model) => <small>{lang.t("chat.lastResponseModel", { model: model() })}</small>}
          </Show>
          <Show when={!s.id}>
            <label>
              {lang.t("chat.runner")}
              <select value={s.runner || ""} onChange={(e) => c.configure({ runner: e.currentTarget.value || null })}>
                <Show when={!s.runner}>
                  <option value="">{lang.t("chat.chooseRunner")}</option>
                </Show>
                <Show when={s.runner && !choices()?.runners.some((r) => r.id === s.runner)}>
                  <option value={s.runner!}>{s.runner}</option>
                </Show>
                <For each={choices()?.runners}>
                  {(r) => (
                    <option value={r.id} selected={s.runner === r.id}>
                      {[r.name, r.own && lang.t("chat.thisMachine"), presence(r.presence)].filter(Boolean).join(" · ")}
                    </option>
                  )}
                </For>
              </select>
            </label>
          </Show>
          <Show when={!s.snapshot.detail?.bot} fallback={<p>Permissions and tools follow this Bot's Preset.</p>}>
            <label>
              {lang.t("chat.permissions")}
              <select
                disabled={s.loadingChoices || !choices()?.approvals.length}
                value={s.approval}
                onChange={(e) => c.configure({ approval: e.currentTarget.value as Approval })}
              >
                <For each={s.loadingChoices ? [] : choices()?.approvals}>
                  {(mode) => (
                    <option value={mode} selected={mode === s.approval}>
                      {lang.t(`chat.${mode}`)}
                    </option>
                  )}
                </For>
              </select>
            </label>
          </Show>
          <ModeControls chat={c} />
          <Show when={choices()?.modes === null}>
            <small>{lang.t("chat.modesUnavailable")}</small>
          </Show>
          <label>
            {lang.t("chat.delivery")}
            <select
              value={settings.general.followUpBehavior()}
              onChange={(e) =>
                settings.general.setFollowUpBehavior(e.currentTarget.value === "queue" ? "queue" : "steer")
              }
            >
              <option value="steer">{lang.t("chat.steer")}</option>
              <option value="queue">{lang.t("chat.queue")}</option>
            </select>
          </label>
        </div>
      </Popover>
      <Show when={s.snapshot.busy && c.writable() && (c.hasDraft() || c.latestSteer())}>
        <Button type="button" disabled={s.sending} onClick={p.onSteer}>
          {lang.t(c.hasDraft() ? "chat.steer_now" : "chat.promote")}
        </Button>
      </Show>
    </div>
  )
}
