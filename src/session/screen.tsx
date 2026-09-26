import { Loader } from "@opencode/ui/loader"
import { readRetry } from "@/runtime/server/read-errors"
import { IconButton } from "@opencode/ui/icon-button"
import { Icon } from "@opencode/ui/icon"
import { ScrollView } from "@opencode/ui/scroll-view"
import { createMemo, onCleanup, onMount, Show } from "solid-js"
import { SessionHeader } from "@/session/header/session-header"
import { useSettings } from "@/settings/model"
import { ComposerDropzone } from "@/composer/dropzone"
import { disposeSessionSync, initializeSessionSync } from "@/runtime/server/sync-session-compact"
import { currentLocalAgent, currentRuntime, state } from "@/runtime/server/session-store-compact"
import { ErrorBanner } from "@/shell/errors/banner-compact"
import { useSessionTranscripts } from "@/shell/routes/session-transcript"
import { createSessionTimelineData, SessionUIProvider } from "@/shell/routes/session-ui-provider"
import { AgentWelcome } from "@/session/agent-welcome-compact"
import { createActiveSessionRegion, ActiveSessionComposerRegion } from "@/session/composer/region"
import {
  SESSION_EMPTY_STATE_CLASS,
  SESSION_LOADING_STATE_CLASS,
  SESSION_MESSAGE_SCROLLER_CLASS,
  SESSION_ROUTE_FRAME_CLASS,
  useSessionLayout,
} from "@/session/screen-layout-compact"
import { CompactMessageTimeline } from "@/session/timeline/message-timeline-compact"
import { createCompactTimelineModel } from "@/session/timeline/model-compact"
import { createSessionTimelineInteraction } from "@/session/timeline/interaction"
import { useMessagePicker } from "@/session/commands/message-picker"
import { createTurnDiffSource } from "@/session/timeline/turn-diffs"
import { SHOW_FILE_TREE_PANEL } from "@/constants/session"
import { createSessionFiles, SessionSidePanel } from "@/session/files/session-side-panel"
import { SessionFileView } from "@/session/files/file-tabs"
import { pathToFileUrl } from "@/session/files/file-tree"
import { resolveOpenInAppPath } from "@/session/files/open-in-app-path"
import { sessionDirectory } from "@/session/directory"

export function SessionPage() {
  const settings = useSettings()
  const transcripts = useSessionTranscripts(currentRuntime)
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
  const sessionUiData = createSessionTimelineData(
    () => state.session,
    () => state.sessionStatus,
  )

  const interaction = createSessionTimelineInteraction({ identity: currentRuntime })
  const pickMessage = useMessagePicker("jump", timeline.visibleMessages)
  const openJump = () => {
    const runtime = currentRuntime()
    if (runtime && !state.recentSessionSwitchingID) pickMessage(runtime, interaction.actions.jumpToMessage)
  }
  const turnDiff = createMemo(() => {
    if (!settings.general.showTurnDiffs()) return
    const runtime = currentRuntime()
    if (!runtime) return
    return createTurnDiffSource({
      sessionID: runtime.id,
      diff: runtime.api.session.diff,
      signal: runtime.signal,
      messages: timeline.visibleMessages,
    })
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
              <div
                class="relative min-h-0"
                on:pointerdown={{ capture: true, handleEvent: interaction.view.markInput }}
                on:keydown={{ capture: true, handleEvent: interaction.view.markInput }}
                on:click={{ capture: true, handleEvent: interaction.view.markInput }}
                on:wheel={{ passive: true, handleEvent: interaction.view.markInput }}
                on:focusin={interaction.view.markInput}
              >
                <ScrollView
                  data-slot="session-message-scroller"
                  class={`${SESSION_MESSAGE_SCROLLER_CLASS} h-full`}
                  viewportRef={interaction.view.setScrollRef}
                  onScroll={interaction.view.onScroll}
                  onKeyDown={interaction.view.onKeyDown}
                >
                  <div ref={interaction.view.setContentRef} class="grid min-h-full">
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
                            <AgentWelcome />
                          </div>
                        }
                      >
                        <Show when={currentRuntime()?.shells()} keyed>
                          {(shells) => (
                            <SessionUIProvider
                              runtime={currentRuntime()}
                              data={sessionUiData()}
                              sessionID={state.session?.id}
                              onNavigateToSession={transcripts.child}
                              references={transcripts}
                              directory={state.session ? sessionDirectory(state.session) : ""}
                              turnDiff={turnDiff()}
                              shellRunning={shells.running}
                              shellOutput={shells.output}
                            >
                              <CompactMessageTimeline
                                cardTarget={region.cardTarget}
                                document={timeline.document()}
                                actions={region.actions.timeline}
                                showReasoningSummaries={settings.general.showReasoningSummaries()}
                                shellToolDefaultOpen={settings.general.shellToolPartsExpanded()}
                                editToolDefaultOpen={settings.general.editToolPartsExpanded()}
                                onPointerGesture={interaction.view.markUserScroll}
                              />
                            </SessionUIProvider>
                          )}
                        </Show>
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
              </div>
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

          <Show when={state.error}>{(error) => <ErrorBanner error={error()} retry={readRetry()} />}</Show>

          <ActiveSessionComposerRegion model={region.active} suggestionBoundary={interaction.scroller} />
        </div>
      </div>
    </div>
  )
}

export default SessionPage
