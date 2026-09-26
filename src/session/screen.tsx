import { useDialog } from "@opencode/ui/context/dialog"
import { IconButton } from "@opencode/ui/icon-button"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { ScrollView } from "@opencode/ui/scroll-view"
import { createEffect, createMemo, on, onCleanup, onMount, Show, type JSX } from "solid-js"
import { usesMacShortcuts } from "@/runtime/platform/keyboard"
import { readRetry } from "@/runtime/server/read-errors"
import { SessionHeader } from "@/session/header/session-header"
import { useSettings } from "@/settings/model"
import { ComposerDropzone } from "@/composer/dropzone"
import { disposeSessionSync, initializeSessionSync } from "@/runtime/server/sync-session-compact"
import { currentDraft, currentLocalAgent, currentRuntime, state } from "@/runtime/server/session-store-compact"
import { Button } from "@opencode/ui/button"
import { prompt } from "@/composer/persistence-singleton"
import { clearStop, stopRecords } from "@/composer/stop-recovery"
import { rune } from "@/runtime/rune/state"
import { useLanguage } from "@/runtime/i18n/language"
import { ErrorBanner } from "@/shell/errors/banner-compact"
import { useSessionTranscripts } from "@/shell/routes/session-transcript"
import { SessionReferenceProvider } from "@/shell/routes/session-ui-provider"
import { AgentWelcome } from "@/session/agent-welcome-compact"
import { createActiveSessionRegion, ActiveSessionComposerRegion } from "@/session/composer/region"
import {
  SESSION_EMPTY_STATE_CLASS,
  SESSION_LOADING_STATE_CLASS,
  SESSION_MESSAGE_SCROLLER_CLASS,
  SESSION_ROUTE_FRAME_CLASS,
  useSessionLayout,
} from "@/session/screen-layout-compact"
import { RuntimeMessageTimeline } from "@/session/timeline/message-timeline"
import { createCompactTimelineModel } from "@/session/timeline/model-compact"
import { createSessionTimelineInteraction } from "@/session/timeline/interaction"
import { ownsTimelineNavigation, timelineNavigationKey } from "@/session/timeline/navigation-keys"
import { TimelineSearchBar } from "@/session/timeline/search-bar"
import { createTranscriptSearch } from "@/session/timeline/search-controller"
import { useJumpToMessageDialog } from "@/session/commands/dialog-jump-to-message"
import { createTurnDiffSource } from "@/session/timeline/turn-diffs"
import { isSessionDialogRoot, selectDeliveredPrompts } from "@/session/session-domain"
import { SHOW_FILE_TREE_PANEL } from "@/constants/session"
import { createSessionFiles, SessionSidePanel } from "@/session/files/session-side-panel"
import { SessionFileView } from "@/session/files/file-tabs"
import { pathToFileUrl } from "@/session/files/file-tree"
import { resolveOpenInAppPath } from "@/session/files/open-in-app-path"

export function SessionPage() {
  const transcripts = useSessionTranscripts(() => currentRuntime() ?? currentDraft())
  return (
    <SessionReferenceProvider references={transcripts}>
      <SessionScreen onNavigateToSession={transcripts.child} />
    </SessionReferenceProvider>
  )
}

function SessionScreen(props: { onNavigateToSession: (id: string) => void }) {
  const settings = useSettings()
  const language = useLanguage()
  const occupied = () => !!(prompt.current() || prompt.attachments().length || prompt.capture().cards?.length)
  const recovery = createMemo(() => {
    const session = state.session?.id
    if (!rune() || !session) return
    const record = stopRecords(session)[0]
    if (record) return { session, ...record }
  })
  const dialog = useDialog()
  const timeline = createCompactTimelineModel({
    sessionID: () => state.session?.id ?? "",
    messages: () => state.sessionMessages,
    loading: () => state.messagesLoading,
    revertMessageID: () => state.session?.revert?.messageID,
    status: () => state.sessionStatus,
  })
  const region = createActiveSessionRegion(timeline.visibleMessages)
  const files = SHOW_FILE_TREE_PANEL ? createSessionFiles() : undefined
  const layout = useSessionLayout({
    userDialogCount: timeline.userDialogCount,
  })
  const interaction = createSessionTimelineInteraction({
    identity: currentRuntime,
    revertBoundary: () => state.session?.revert?.messageID,
    windowStart: createMemo(() => timeline.visibleMessages().find(isSessionDialogRoot)?.id),
  })
  const pickMessage = useJumpToMessageDialog(timeline.visibleMessages)
  const search = createTranscriptSearch({ viewport: interaction.scroller, scrollTo: interaction.actions.scrollToMatch })
  createEffect(on(currentRuntime, () => search.close(false), { defer: true }))
  const openJump = () => {
    const runtime = currentRuntime()
    if (runtime && !state.recentSessionSwitchingID) pickMessage(runtime, interaction.actions.jumpToMessage)
  }
  const onNavigationKeyDown: JSX.EventHandler<HTMLElement, KeyboardEvent> = (event) => {
    const key = timelineNavigationKey(event, usesMacShortcuts())
    if (!key || dialog.active || !ownsTimelineNavigation(event, event.currentTarget, interaction.scroller())) return
    const runtime = currentRuntime()
    if (!runtime?.alive() || state.recentSessionSwitchingID || !timeline.ready()) return
    if (key === "find") {
      if (!timeline.userDialogCount()) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) search.open(event.target as HTMLElement)
      return
    }
    const prompts = selectDeliveredPrompts(timeline.visibleMessages(), runtime)
    if (!prompts.length) return

    event.preventDefault()
    event.stopPropagation()
    if (key === "open") {
      if (!event.repeat) openJump()
      return
    }
    interaction.actions.navigateMessage(key === "previous" ? -1 : 1, prompts)
  }
  const turnDiff = createTurnDiffSource({
    runtime: currentRuntime,
    enabled: settings.general.showTurnDiffs,
    messages: timeline.visibleMessages,
  })

  const toggleReasoningSummaries = () => {
    settings.general.setShowReasoningSummaries(!settings.general.showReasoningSummaries())
  }

  onMount(() => {
    void initializeSessionSync()
    onCleanup(disposeSessionSync)
  })

  return (
    <div data-component="session-screen" class={SESSION_ROUTE_FRAME_CLASS}>
      <ComposerDropzone active={region.active.drop.active()} identity={() => state.session?.id} />
      <SessionHeader
        {...layout.header()}
        cardTarget={region.cardTarget}
        revert={region.actions.revert}
        onJumpToMessage={openJump}
        search={search}
        onNavigationKeyDown={onNavigationKeyDown}
        showReasoningSummaries={settings.general.showReasoningSummaries()}
        onToggleReasoningSummaries={toggleReasoningSummaries}
      />

      <div class="session-workspace">
        <Show when={files}>{(model) => <SessionSidePanel model={model()} />}</Show>
        <div class="session-conversation">
          <Show
            when={files?.view.active}
            keyed
            fallback={
              <main
                class="relative flex min-h-0 flex-col"
                onKeyDown={onNavigationKeyDown}
                on:pointerdown={{ capture: true, handleEvent: interaction.view.markInput }}
                on:keydown={{ capture: true, handleEvent: interaction.view.markInput }}
                on:click={{ capture: true, handleEvent: interaction.view.markInput }}
                on:wheel={{ passive: true, handleEvent: interaction.view.markInput }}
                on:focusin={interaction.view.markInput}
              >
                <TimelineSearchBar controller={search} class="px-11 max-[720px]:px-3.5" />
                <ScrollView
                  data-slot="session-message-scroller"
                  class={`${SESSION_MESSAGE_SCROLLER_CLASS} flex-1`}
                  viewportRef={interaction.view.setScrollRef}
                  onScroll={interaction.view.onScroll}
                  onKeyDown={interaction.view.onKeyDown}
                >
                  <div ref={interaction.view.setContentRef} class="grid min-h-full grid-cols-1">
                    <Show
                      when={state.status !== "loading" && timeline.ready()}
                      fallback={
                        <div class={SESSION_LOADING_STATE_CLASS}>
                          <Loader class="h-6 w-6" />
                          <span>{layout.language.t("session.loading", { agent: currentLocalAgent() })}</span>
                        </div>
                      }
                    >
                      <Show
                        when={timeline.visibleMessages().length > 0}
                        fallback={
                          <div class={SESSION_EMPTY_STATE_CLASS}>
                            <AgentWelcome composer={region.active.composer} />
                          </div>
                        }
                      >
                        <RuntimeMessageTimeline
                          runtime={currentRuntime()}
                          session={state.session}
                          onNavigateToSession={props.onNavigateToSession}
                          turnDiff={turnDiff()}
                          cardTarget={region.cardTarget}
                          document={timeline.document()}
                          actions={region.actions.timeline}
                          onPointerGesture={interaction.view.markUserScroll}
                        />
                      </Show>
                    </Show>
                  </div>
                </ScrollView>
                <Show when={interaction.scroll.jump}>
                  <IconButton
                    icon={<Icon name="arrow-down-to-line" />}
                    size="large"
                    variant="neutral"
                    class="absolute bottom-6 left-1/2 z-10 -translate-x-1/2 shadow-md"
                    aria-label={layout.language.t("session.messages.jumpToLatest")}
                    title={layout.language.t("session.messages.jumpToLatest")}
                    onClick={interaction.actions.resume}
                  />
                </Show>
              </main>
            }
          >
            {(path) => (
              <SessionFileView
                model={files!}
                path={path}
                disabled={region.active.composer.disabled()}
                onAdd={(path) => {
                  region.active.composer.addFile({
                    type: "file",
                    path,
                    content: `@${path}`,
                    start: 0,
                    end: 0,
                    url: pathToFileUrl(resolveOpenInAppPath(files!.file.directory(), path)),
                  })
                }}
              />
            )}
          </Show>

          <Show when={recovery()} keyed>
            {(record) => (
              <div role="alert" class="mx-[22px] flex items-center gap-2 text-[13px]">
                <span>{language.t(record.draft ? "error.stopRecover" : "error.stopUnconfirmed")}</span>
                <Button
                  size="small"
                  disabled={!!record.draft && occupied()}
                  onClick={() => {
                    if (record.session !== state.session?.id) return
                    if (record.draft) {
                      if (occupied()) return
                      prompt.restore(record.draft)
                    }
                    clearStop(record.session, record.id)
                  }}
                >
                  {language.t(record.draft ? "error.restorePrompt" : "error.stopReviewed")}
                </Button>
              </div>
            )}
          </Show>
          <Show when={state.error}>{(error) => <ErrorBanner error={error()} retry={readRetry()} />}</Show>

          <ActiveSessionComposerRegion model={region.active} suggestionBoundary={interaction.scroller} />
        </div>
      </div>
    </div>
  )
}

export default SessionPage
