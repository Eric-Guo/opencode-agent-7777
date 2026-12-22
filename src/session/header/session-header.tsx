import { rune } from "@/runtime/rune/state"
import { RuneJobs } from "./rune-jobs"
import { Icon } from "@opencode/ui/icon"
import { createResource, createSignal, Show, type JSX } from "solid-js"
import { HISTORY_DIALOG_LIMIT } from "@/constants/session"
import { useLanguage, type Locale } from "@/runtime/i18n/language"
import { usesMacShortcuts } from "@/runtime/platform/keyboard"
import { getDesktopCybrosCurrentUser, windowsElectron } from "@/runtime/platform/platform-bridge"
import type { CybrosCurrentUser } from "@opencode/desktop-bridge/desktop-renderer"
import { currentRuntime, state } from "@/runtime/server/session-store-compact"
import { HomeSessionsRegion } from "@/home/sessions/region"
import { SessionOptions } from "./session-options"
import { HeaderActionButton, SessionHeaderActions } from "./session-header-actions"
import { RecorderControl } from "@/session/header/recorder-control"
import { SessionContextUsage } from "@/context/indicator"
import type { SessionRevert } from "@/session/revert"
import { SettingsGeneral } from "@/settings/general/general"
import type { ComposerCardTarget } from "@/session/composer/region"
import { ReviewTrigger } from "@/review/trigger-compact"
import { TimelineSearchTrigger } from "@/session/timeline/search-bar"
import type { TimelineSearchController } from "@/session/timeline/search-controller"
import { CompactProjectSelector } from "@/my-todo/project-selector-compact"

const CYBROS_CURRENT_USER_URL = "https://cybros.thape.com.cn/api/sigma_agents/me.json"

function nextLocale(locale: Locale): Locale {
  return locale === "en" ? "zh" : "en"
}

async function fetchCybrosCurrentUser(ssoJwtSecretKey?: string) {
  const desktopUser = await getDesktopCybrosCurrentUser()
  if (desktopUser) return desktopUser
  if (!ssoJwtSecretKey) return

  const response = await fetch(CYBROS_CURRENT_USER_URL, {
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${ssoJwtSecretKey}`,
    },
  })
  if (!response.ok) throw new Error(`Failed to load Cybros user: ${response.status}`)

  return response.json() as Promise<CybrosCurrentUser>
}

export function SessionHeader(props: {
  cardTarget: () => ComposerCardTarget | undefined
  revert: SessionRevert
  status: string
  userDialogCount: number
  onJumpToMessage: () => void
  search: TimelineSearchController
  onNavigationKeyDown: JSX.EventHandler<HTMLElement, KeyboardEvent>
  showReasoningSummaries: boolean
  newSessionPending: boolean
  newSessionDisabled: boolean
  onToggleReasoningSummaries: () => void
  onNewSession: () => void
}) {
  const language = useLanguage()
  const targetLocale = () => nextLocale(language.locale())
  const [recorderStatusSummary, setRecorderStatusSummary] = createSignal(language.t("recorder.status.fetch"))
  const [cybrosCurrentUser] = createResource(
    () => !rune() && { ssoJwtSecretKey: state.server?.ssoJwtSecretKey },
    ({ ssoJwtSecretKey }) => fetchCybrosCurrentUser(ssoJwtSecretKey),
  )

  return (
    <header
      data-slot="session-header"
      data-windows-electron={windowsElectron ? "true" : undefined}
      onKeyDown={props.onNavigationKeyDown}
      class="flex min-w-0 items-center justify-between gap-4 bg-v2-background-bg-deep px-11 pb-4 pt-5 [-webkit-app-region:drag] select-none max-[720px]:flex-wrap max-[720px]:gap-2 max-[720px]:px-[18px] max-[720px]:pb-3 max-[720px]:pt-[18px]"
    >
      <div class="min-w-0 max-[720px]:w-full">
        <h1 class="m-0 min-w-0">
          <Show when={!rune()} fallback={<span data-slot="meeting-title">PLM Meeting</span>}>
            <CompactProjectSelector />
          </Show>
        </h1>
        <p class="m-0 mt-1 text-xs leading-[1.2] text-v2-text-text-faint">
          {props.status} · {rune() ? language.t("meeting.electron") : recorderStatusSummary()}
        </p>
      </div>
      <div
        data-slot="session-header-controls"
        class="flex shrink-0 items-center gap-2 [-webkit-app-region:no-drag] mt-5 max-[720px]:mt-0 max-[720px]:max-w-full max-[720px]:flex-wrap"
      >
        <Show when={rune() && state.session && !state.session.parentID && currentRuntime()} keyed>
          {(_runtime) => <RuneJobs />}
        </Show>
        <Show when={cybrosCurrentUser()}>
          {(user) => (
            <div class="inline-flex h-[30px] items-center justify-center px-2 text-xs font-[650] text-v2-text-text-muted select-none">
              {user().chinese_name} ({user().clerk_code})
            </div>
          )}
        </Show>
        <Show when={currentRuntime() && props.userDialogCount > 0}>
          <TimelineSearchTrigger controller={props.search} disabled={!!state.recentSessionSwitchingID} />
        </Show>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-keyshortcuts={usesMacShortcuts() ? "Meta+Alt+G" : "Control+Alt+G"}
          aria-label={language.t("session.messages.jumpToMessage", {
            count: props.userDialogCount,
            limit: HISTORY_DIALOG_LIMIT,
          })}
          title={language.t("dialog.jump.title")}
          disabled={!currentRuntime() || !props.userDialogCount || !!state.recentSessionSwitchingID}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            props.onJumpToMessage()
          }}
          class="inline-flex h-[30px] min-w-[30px] items-center justify-center gap-1 rounded-full px-2 text-xs font-[650] text-v2-text-text-muted select-none hover:enabled:bg-v2-overlay-simple-overlay-hover hover:enabled:text-v2-text-text-base [&_[data-component=icon]]:h-3.5 [&_[data-component=icon]]:w-3.5"
        >
          <Icon name="speech-bubble" />
          <span>{props.userDialogCount}</span>
          <span>/</span>
          <span>{HISTORY_DIALOG_LIMIT}</span>
        </button>
        <Show when={state.session && !state.session.parentID && currentRuntime()} keyed>
          {(runtime) => <SessionOptions session={runtime.view().session} />}
        </Show>
        <SessionHeaderActions revert={props.revert} />
        <ReviewTrigger cardTarget={props.cardTarget} />
        <HeaderActionButton
          padded
          label={language.t("session.new")}
          icon={<Icon name="plus" />}
          disabled={props.newSessionPending || props.newSessionDisabled}
          onClick={props.onNewSession}
        />
        <button
          type="button"
          data-slot="session-header-mode-toggle"
          class="inline-flex h-[30px] min-w-[92px] items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-[650] hover:enabled:border-v2-border-border-strong hover:enabled:bg-v2-overlay-simple-overlay-hover hover:enabled:text-v2-text-text-base max-[720px]:min-w-[30px] max-[720px]:px-2 [&_[data-component=icon]]:h-3.5 [&_[data-component=icon]]:w-3.5"
          classList={{
            "border-v2-border-border-strong bg-v2-overlay-simple-overlay-hover text-v2-text-text-base":
              props.showReasoningSummaries,
            "border-v2-border-border-base bg-v2-background-bg-layer-01 text-v2-text-text-muted":
              !props.showReasoningSummaries,
          }}
          aria-label={language.t("session.thinking.toggle")}
          aria-pressed={props.showReasoningSummaries}
          title={language.t("session.thinking.toggle")}
          onClick={props.onToggleReasoningSummaries}
        >
          <Icon name="brain" />
          <span data-slot="session-header-control-label" class="max-[720px]:hidden">
            {language.t("session.thinking")}
          </span>
        </button>
        <SessionContextUsage />
        <HomeSessionsRegion />
        <SettingsGeneral />
        <button
          type="button"
          class="inline-flex h-[30px] min-w-[48px] items-center justify-center gap-1.5 rounded-full border border-v2-border-border-base bg-v2-background-bg-layer-01 px-2 text-xs font-[650] text-v2-text-text-muted hover:border-v2-border-border-strong hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base max-[720px]:px-2 [&_[data-component=icon]]:h-3.5 [&_[data-component=icon]]:w-3.5"
          aria-label={language.t("language.switch", { language: language.label(targetLocale()) })}
          onClick={() => language.setLocale(targetLocale())}
        >
          {language.locale().toUpperCase()}
        </button>
        <Show when={!rune()}>
          <RecorderControl onStatusSummaryChange={setRecorderStatusSummary} />
        </Show>
      </div>
    </header>
  )
}
