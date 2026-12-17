import { createMemo, Show, useContext, type JSX } from "solid-js"
import { ConversationActions } from "./conversation-actions"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { HISTORY_DIALOG_LIMIT } from "@/constants/session"
import { HomeSessionsRegion } from "@/home/sessions/region"
import type { createChatController } from "@/nexus/controller"
import { usesMacShortcuts } from "@/runtime/platform/keyboard"
import { TimelineSearchTrigger } from "@/session/timeline/search-bar"
import type { TimelineSearchController } from "@/session/timeline/search-controller"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings } from "@/settings/model"
import type { createSessionExporter } from "../commands/export-session"
import { createSessionActions } from "../commands/session-actions"
import { ModuleContext } from "@/management/context"
import { SessionOptions } from "./session-options"

export function SessionHeader(props: {
  chat: ReturnType<typeof createChatController>
  exporter: ReturnType<typeof createSessionExporter>
  workspacePicker: JSX.Element
  onSettings: () => void
  contextUsage: JSX.Element
  search?: TimelineSearchController
  dialogCount: number
  review?: JSX.Element
  onNavigationKeyDown: JSX.EventHandler<HTMLElement, KeyboardEvent>
  onJumpToMessage?: () => void
  onForkFromMessage?: () => void
  windowDrag: boolean
  browser?: { open: boolean; toggle(): void }
}) {
  const chat = props.chat
  const s = chat.s
  const language = useLanguage()
  const settings = useSettings().general
  const dock = useContext(ModuleContext)?.dock
  const actions = createSessionActions(chat)
  const target = createMemo(() => {
    if (s.id && s.connection) return { id: s.id, scope: s.connection.scope }
  })
  const title = () => s.snapshot.detail?.title || s.connection?.agent || "OpenCode"
  function rename() {
    const conversation = target()
    const detail = s.snapshot.detail
    if (conversation && detail) actions.show("rename", conversation, detail, title())
  }
  return (
    <header
      data-slot="session-header"
      onKeyDown={props.onNavigationKeyDown}
      data-tauri-drag-region={props.windowDrag ? "" : undefined}
      class="flex flex-wrap items-center justify-between gap-4 px-11 pb-4 pt-5 max-[720px]:px-[18px]"
    >
      <div class="min-w-0 max-w-full flex-[1_1_16rem]">
        <div class="flex min-w-0 items-center gap-2 text-xl font-[720]">
          {props.workspacePicker}
          <Show when={s.snapshot.detail && target()}>
            {(conversation) => (
              <>
                <span aria-hidden="true" class="text-base font-normal text-v2-text-text-faint">/</span>
                <button
                  type="button"
                  class="nexus-conversation-title truncate rounded-sm text-start enabled:cursor-pointer enabled:hover:underline"
                  title={language.t("command.session.rename")}
                  aria-haspopup="dialog"
                  disabled={!chat.manageable() || s.sending || actions.titles.busy(conversation())}
                  onClick={rename}
                >
                  {title()}
                </button>
              </>
            )}
          </Show>
        </div>
        <p class="text-xs text-v2-text-text-faint">
          <Show when={s.snapshot.detail?.runner}>
            {s.snapshot.detail?.runner}
            {" · "}
          </Show>
          <Show when={s.snapshot.detail?.archived}>
            {language.t("chat.archived")}
            {" · "}
          </Show>
          {language.t(
            s.connecting
              ? "session.status.starting"
              : !s.connection
                ? "session.status.offline"
                : s.sending
                  ? "session.status.sending"
                  : s.snapshot.decisions.length || s.snapshot.problem
                    ? "chat.attention"
                    : s.snapshot.busy
                      ? "session.status.working"
                      : "session.status.ready",
          )}
        </p>
      </div>
      <div data-slot="session-header-controls" class="flex flex-wrap gap-2 items-center text-xs">
        <span>{s.connection?.user}</span>
        <Show when={props.search}>{(search) => <TimelineSearchTrigger controller={search()} />}</Show>
        <Button
          icon="speech-bubble"
          aria-keyshortcuts={usesMacShortcuts() ? "Meta+Alt+G" : "Control+Alt+G"}
          variant="ghost-muted"
          aria-haspopup="dialog"
          aria-label={
            s.snapshot.expanded
              ? language.t("dialog.jump.title")
              : language.t("session.messages.jumpToMessage", { count: props.dialogCount, limit: HISTORY_DIALOG_LIMIT })
          }
          title={language.t("dialog.jump.title")}
          disabled={!props.onJumpToMessage}
          onClick={(event: MouseEvent & { currentTarget: HTMLButtonElement }) => {
            event.currentTarget.focus({ preventScroll: true })
            props.onJumpToMessage?.()
          }}
        >
          <span>
            {props.dialogCount}
            {s.snapshot.expanded ? "" : "/" + HISTORY_DIALOG_LIMIT}
          </span>
        </Button>
        <Show when={props.exporter.available() && target()}>
          {(conversation) => (
            <SessionOptions
              target={conversation()}
              title={title()}
              detail={s.snapshot.detail}
              busy={s.sending}
              exporter={props.exporter}
              actions={actions}
              onFork={props.onForkFromMessage}
            />
          )}
        </Show>
        <IconButton
          size="large"
          class="w-auto px-[11px] enabled:cursor-pointer"
          icon={<Icon name="plus" />}
          disabled={!s.connection || s.sending}
          aria-label={language.t("session.new")}
          onClick={() => chat.select("")}
        />
        <IconButton
          icon={<Icon name="brain" />}
          aria-label={language.t("session.thinking.toggle")}
          title={language.t("session.thinking.toggle")}
          aria-pressed={settings.showReasoningSummaries()}
          state={settings.showReasoningSummaries() ? "pressed" : "rest"}
          onClick={() => settings.setShowReasoningSummaries(!settings.showReasoningSummaries())}
        />
        {props.contextUsage}
        <HomeSessionsRegion chat={chat} exporter={props.exporter} actions={actions} />
        {props.review}
        <Show when={dock?.address()}>
          <IconButton
            data-action="open-dock"
            icon={<Icon name="layout-right" />}
            aria-label={language.t("dock.title")}
            aria-expanded={dock?.visible()}
            aria-controls="nexus-conversation-dock"
            title={language.t("dock.title")}
            onClick={() => dock?.open()}
          />
        </Show>
        <ConversationActions chat={chat} />
        <IconButton
          data-action="open-settings"
          icon={<Icon name="settings-gear" />}
          aria-haspopup="dialog"
          aria-label={language.t("settings.title")}
          title={language.t("settings.title")}
          onClick={props.onSettings}
        />
        <Show when={props.browser}>
          {(browser) => (
            <IconButton
              size="large"
              class="w-auto px-[11px] enabled:cursor-pointer"
              icon={<Icon name="globe" />}
              aria-label={language.t("browser.title")}
              aria-expanded={browser().open}
              aria-controls="nexus-browser-pane"
              onClick={() => browser().toggle()}
            />
          )}
        </Show>
        <Button onClick={() => language.setLocale(language.locale() === "en" ? "zh" : "en")}>
          {language.locale().toUpperCase()}
        </Button>
      </div>
    </header>
  )
}
