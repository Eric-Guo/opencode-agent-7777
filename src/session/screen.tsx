import { createEffect, createMemo, onCleanup, on, Show, type JSX } from "solid-js"
import { useDialog } from "@opencode/ui/context/dialog"
import { Button } from "@opencode/ui/button"
import { IconButton } from "@opencode/ui/icon-button"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { showToast } from "@opencode/ui/toast"
import { SessionTodoPill } from "./composer/todo-pill"
import { todoPlan } from "./composer/todos"
import { TimelineSearchBar } from "@/session/timeline/search-bar"
import { createTranscriptSearch } from "@/session/timeline/search-controller"
import { HistoryReviewButton } from "@/review/history"
import { SessionContextUsage } from "@/context/indicator"
import { SessionHeader } from "./header/session-header"
import { ScrollView } from "@opencode/ui/scroll-view"
import { ComposerEditor } from "@/composer/editor/editor"
import { createComposerEditor } from "@/composer/editor/interaction"
import { createClientSlashCommands } from "@/composer/client-slash-command"
import { createSessionSearch } from "@/composer/model"
import type { ComposerCardTarget } from "@/composer/types"
import { HISTORY_DIALOG_LIMIT, SET_DOCUMENT_TITLE } from "@/constants/session"
import { Management } from "@/management/shell"
import { createChatController } from "@/nexus/controller"
import { createNavigation } from "@/nexus/navigation"
import { timeline } from "@/nexus/timeline"
import { createQuestionDraftCache } from "./requests/question-drafts"
import { DecisionDock } from "@/nexus/decision"
import { useLanguage } from "@/runtime/i18n/language"
import { usesMacShortcuts } from "@/runtime/platform/keyboard"
import { isElectronUserAgent } from "@/runtime/platform/platform-bridge"
import { ErrorBanner } from "@/shell/errors/banner-compact"
import { NexusMessageTimeline, SessionReferenceProvider } from "@/shell/routes/session-ui-provider"
import { AgentWelcome } from "./agent-welcome-compact"
import "@/nexus/chat.css"
import { SendControls } from "@/nexus/send-controls"
import { useSettings } from "@/settings/model"
import { ownsTimelineNavigation, timelineNavigationKey } from "./timeline/navigation-keys"
import { createSessionTimelineInteraction } from "./timeline/interaction"
import { createSessionCompactor } from "./commands/compact"
import { createSessionExporter } from "./commands/export-session"
import { useJumpToMessageDialog } from "./commands/dialog-jump-to-message"
import { createSessionFork } from "./fork"
import { BrowserPane, createSessionBrowser } from "./browser/pane"
import { SessionQueuePanel } from "./composer/queue-panel"
import { createQueueEdit } from "./composer/queue-edit"

export default function SessionPage() {
  const chat = createChatController()
  const navigation = createNavigation(chat)
  const browser = createSessionBrowser()
  const settings = useSettings()
  const s = chat.s
  const language = useLanguage()
  const plan = createMemo(() => todoPlan(s.snapshot.todos))
  const doc = createMemo(() => timeline(s.id, s.snapshot, s.live, s.connection))
  const dialog = useDialog()
  const conversation = createMemo(() => JSON.stringify([s.connection?.scope, s.id]))
  const draft = chat.draft
  const agent = () => s.connection?.agent || "OpenCode"
  const exportOwner = createMemo(() => {
    const scope = s.connection?.scope
    if (scope && !navigation.page()) return { id: s.id, scope }
  })
  const exporter = createSessionExporter(exportOwner, () => s.hydrated && !s.accessDenied)
  const visiblePrompts = createMemo(() => doc().messages.filter((message) => message.type === "user"))
  const jumpPrompts = createMemo(() => {
    const delivered = new Set(s.snapshot.turns.filter((turn) => !turn.kind).map((turn) => turn.id + "-prompt"))
    return visiblePrompts()
      .slice(-HISTORY_DIALOG_LIMIT)
      .filter((message) => delivered.has(message.id))
  })
  const sessionToolsOwner = createMemo(() => (s.hydrated && !s.accessDenied ? exportOwner() : undefined))
  const interaction = createSessionTimelineInteraction({
    identity: conversation,
    windowStart: createMemo(() => jumpPrompts()[0]?.id),
  })
  const search = createTranscriptSearch({ viewport: interaction.scroller, scrollTo: interaction.actions.scrollToMatch })
  const canSearch = () => sessionToolsOwner()?.id && doc().messages.length > 0
  createEffect(on(conversation, () => search.close(false), { defer: true }))
  createEffect(() => {
    if (!canSearch()) search.close(false)
  })
  const openJump = useJumpToMessageDialog(sessionToolsOwner, jumpPrompts, interaction.actions.jumpToMessage)
  const onNavigationKeyDown: JSX.EventHandler<HTMLElement, KeyboardEvent> = (event) => {
    const key = timelineNavigationKey(event, usesMacShortcuts())
    if (!key || dialog.active || !ownsTimelineNavigation(event, event.currentTarget, interaction.scroller())) return
    if (key === "find") {
      if (!canSearch()) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) search.open(event.target as HTMLElement)
      return
    }
    if (!sessionToolsOwner()?.id || !jumpPrompts().length) return
    event.preventDefault()
    event.stopPropagation()
    if (key === "open") {
      if (!event.repeat) openJump()
      return
    }
    interaction.actions.navigateMessage(key === "previous" ? -1 : 1, jumpPrompts())
  }
  const fork = createSessionFork(chat, sessionToolsOwner, jumpPrompts)
  const queue = createQueueEdit(chat, () => queueMicrotask(() => editor.restoreFocus()))
  const canCompact = createMemo(() => !queue.edit() && jumpPrompts().length > 0)
  const compact = createSessionCompactor(chat, sessionToolsOwner, canCompact)
  const slash = createClientSlashCommands({
    commands: () => [
      {
        trigger: "export",
        title: language.t("command.session.export"),
        description: language.t("command.session.export.description"),
        unavailable: () => (exporter.available() ? undefined : language.t("toast.session.export.noSession")),
        onSelect: () => void exporter.run(),
      },
      {
        trigger: "compact",
        title: language.t("command.session.compact"),
        description: language.t("command.session.compact.description"),
        unavailable: compact.unavailable,
        onSelect: compact.run,
      },
    ],
    clearText: () => chat.edit(""),
    restoreFocus: () => editor.restoreFocus(),
    onError: (title) => showToast({ title }),
    t: language.t,
  })
  const editor = createComposerEditor({
    store: () => queue.edit()?.draft ?? draft,
    identity: conversation,
    get history() {
      return queue.edit() ? undefined : chat.history
    },
    commands: slash.suggestions,
    context: () => [],
    sessions: () => createSessionSearch(chat, language.intl),
    searchContextFiles: () => [],
    capabilities: {
      shell: false,
      context: true,
      get commands() {
        return !queue.edit()
      },
    },
    onCardComment: chat.updateCardComment,
    onContextRemove: (item) => chat.removeCard(item.key),
    onChange: () => {
      if (!queue.edit()) chat.onDraftChange()
    },
    onSuggestionSelect: slash.select,
    view: {
      placeholder: () => language.t("prompt.message.aria"),
      submit: {
        sendUnmatchedSlash: true,
        available: () => !s.sending,
        queue: {
          count: () => s.snapshot.pending.length,
          delivery: () => settings.general.followUpBehavior(),
          alternate: () => undefined,
          editing: () => queue.edit()?.id,
          cancelEdit: queue.cancel,
          editFirst: () => {
            const first = s.snapshot.pending.find((item) => item.editable)
            return !!first && queue.start(first.id)
          },
        },
        enabled: () => chat.writable() && !s.sending && !queue.saving(),
        stopping: () =>
          !queue.edit() && chat.stoppable() && s.snapshot.busy && !s.sending && (!chat.hasDraft() || !chat.writable()),
        onSubmit: (options) => {
          if (queue.edit()) {
            if (options?.alternate) showToast({ title: language.t("session.queue.keepDelivery") })
            else void queue.save()
            return
          }
          if (!slash.submit(s.draft)) void chat.send(options?.alternate, settings.general.followUpBehavior())
        },
        onStop: () => void chat.stop(),
      },
    },
  })
  const cardTarget = createMemo((): ComposerCardTarget | undefined => {
    if (!s.id || !chat.writable() || queue.edit() || (s.sending && !s.submitting) || navigation.page()) return
    const owner = chat.selectionSignal()
    return {
      add: (card) => !owner.aborted && chat.addCard(card),
      focus: () => {
        if (!owner.aborted) editor.restoreFocus()
      },
    }
  })
  createEffect(
    on(
      () => s.acceptedInput,
      () => editor.resetHistory(),
      { defer: true },
    ),
  )
  createEffect(() => draft[1]("context", "items", s.cards))
  createEffect(() => {
    if (SET_DOCUMENT_TITLE) document.title = agent()
  })
  onCleanup(chat.close)
  const problem = () => s.error || s.streamError || s.snapshot.problem
  const reconnect = async () => {
    if (s.sending || s.connecting) return
    await navigation.reconnect()
    showToast(
      s.connection
        ? { variant: "success", title: language.t("nexus.reconnected") }
        : { variant: "error", title: language.t("nexus.connectionFailed"), description: s.error },
    )
  }
  const questions = createQuestionDraftCache()
  createEffect(() => {
    if (s.hydrated || s.accessDenied) questions.retain(conversation(), s.accessDenied ? [] : s.snapshot.decisions)
  })
  const decisionID = () => {
    const d = s.snapshot.decisions[0]
    return d ? JSON.stringify([conversation(), d.run, d.key]) : undefined
  }
  const transcript = () => (
    <div class="relative isolate h-full min-w-0 flex-1 bg-v2-background-bg-deep">
      <Management
        chat={chat}
        navigation={navigation}
        focusComposer={() => editor.restoreFocus()}
        header={(workspacePicker) => (
          <SessionHeader
            workspacePicker={workspacePicker}
            onSettings={() => navigation.openPage(s.connection ? "Preferences" : "Settings")}
            chat={chat}
            exporter={exporter}
            contextUsage={
              <Show when={sessionToolsOwner()?.id}>
                <SessionContextUsage chat={chat} exporter={exporter} />
              </Show>
            }
            review={
              <Show when={sessionToolsOwner() && jumpPrompts().length}>
                <HistoryReviewButton chat={chat} prompts={jumpPrompts()} cardTarget={cardTarget()} />
              </Show>
            }
            search={canSearch() ? search : undefined}
            dialogCount={visiblePrompts().length}
            onNavigationKeyDown={onNavigationKeyDown}
            onJumpToMessage={sessionToolsOwner() && jumpPrompts().length ? openJump : undefined}
            onForkFromMessage={fork.available() ? fork.open : undefined}
            windowDrag={isElectronUserAgent(navigator.userAgent) && !navigation.page()}
            browser={browser.api ? { open: browser.open(), toggle: browser.toggle } : undefined}
          />
        )}
      >
        <main
          class="relative flex min-h-0 flex-col"
          onKeyDown={onNavigationKeyDown}
          on:pointerdown={{ capture: true, handleEvent: interaction.view.markInput }}
          on:keydown={{ capture: true, handleEvent: interaction.view.markInput }}
          on:click={{ capture: true, handleEvent: interaction.view.markInput }}
          on:wheel={{ passive: true, handleEvent: interaction.view.markInput }}
          on:focusin={interaction.view.markInput}
        >
          <TimelineSearchBar controller={search} class="px-3.5" />
          <ScrollView
            data-slot="session-message-scroller"
            class="min-h-0 flex-1"
            viewportRef={interaction.view.setScrollRef}
            onScroll={interaction.view.onScroll}
            onKeyDown={interaction.view.onKeyDown}
          >
            <div ref={interaction.view.setContentRef} class="grid min-h-full grid-cols-1">
              <Show when={s.id && s.snapshot.turns.length && s.hasOlder}>
                <Button
                  class="justify-self-center"
                  disabled={s.loadingHistory}
                  onClick={() => void chat.earlier(interaction.view.preserveReadingPosition)}
                >
                  Load earlier messages
                </Button>
              </Show>
              <Show
                when={doc().messages.length}
                fallback={
                  <div class="grid place-items-center">
                    <AgentWelcome
                      agent={agent()}
                      disabled={!chat.writable() || (s.sending && !s.submitting) || !!queue.edit()}
                      onPrompt={editor.appendSuggestion}
                    />
                  </div>
                }
              >
                <NexusMessageTimeline
                  chat={chat}
                  document={doc()}
                  cardTarget={cardTarget()}
                  queueEdit={queue}
                  onPointerGesture={interaction.view.markUserScroll}
                />
              </Show>
            </div>
          </ScrollView>
          <Show when={interaction.scroll.jump}>
            <Button
              class="absolute bottom-2 left-1/2"
              aria-label={language.t("session.messages.jumpToLatest")}
              onClick={interaction.actions.resume}
            >
              <Icon name="arrow-down-to-line" />
            </Button>
          </Show>
        </main>
        <div>
          <Show when={problem()}>{(message) => <ErrorBanner error={message()} />}</Show>
          <Show when={problem() || s.connecting}>
            <div class="mx-[22px] mb-3">
              <Button disabled={s.sending || s.connecting} aria-busy={s.connecting} onClick={() => void reconnect()}>
                <Show when={s.connecting}>
                  <Loader />
                </Show>
                {language.t(s.connecting ? "nexus.connecting" : "nexus.reconnect")}
              </Button>
            </div>
          </Show>
        </div>
        <div class="mx-auto w-full max-w-[1120px] px-6 pb-5">
          <Show when={s.snapshot.detail?.owned || s.snapshot.detail?.archived}>
            <p class="chat-hint">{language.t(s.snapshot.detail?.archived ? "chat.archivedHint" : "chat.channel")}</p>
          </Show>
          <Show when={s.snapshot.detail?.writable === false}>
            <p class="chat-hint">{language.t("chat.readOnly")}</p>
          </Show>
          <Show when={s.prepared && !s.sending && chat.writable() && !queue.edit()}>
            <p class="chat-hint">{language.t("chat.prepared")}</p>
          </Show>
          <Show when={s.snapshot.decisions.length > 1}>
            <small>{language.t("chat.position", { current: 1, total: s.snapshot.decisions.length })}</small>
          </Show>
          <Show when={decisionID()} keyed>
            {(_id) => {
              const decision = s.snapshot.decisions[0]
              const { run, key } = decision
              const draft = questions.open(conversation(), decision)
              return (
                <DecisionDock
                  decision={s.snapshot.decisions[0]}
                  draft={draft}
                  sending={s.sending || !chat.writable()}
                  reply={async (response) => {
                    if (await chat.decide(run, key, response)) draft.forget()
                  }}
                />
              )
            }}
          </Show>
          <Show when={queue.error()}>{(message) => <ErrorBanner error={message()} />}</Show>
          <SessionQueuePanel chat={chat} editing={!!queue.edit()} edit={queue.start} />
          <Show when={plan()}>
            {(value) => <SessionTodoPill plan={value()} onRetire={() => editor.restoreFocus()} />}
          </Show>
          <ComposerEditor
            controller={editor}
            disabled={
              (!chat.writable() && !(s.submitting && !s.hydrated && !s.accessDenied)) ||
              (s.sending && !s.submitting) ||
              queue.saving()
            }
            addMenuVisible={false}
            modelControlsVisible={false}
            agentControl={
              <Show
                when={!queue.edit()}
                fallback={
                  <div class="chat-row">
                    <span>{language.t("session.queue.editing")}</span>
                    <Button
                      type="button"
                      size="small"
                      variant="ghost-muted"
                      disabled={queue.saving()}
                      onClick={queue.cancel}
                    >
                      {language.t("ui.common.cancel")}
                    </Button>
                  </div>
                }
              >
                <Show when={chat.writable() && s.id}>
                  <IconButton
                    icon={<Icon name="magnifying-glass-menu" />}
                    variant="ghost-muted"
                    aria-label={language.t("ui.promptInput.commands")}
                    title={language.t("ui.promptInput.commands")}
                    disabled={s.sending}
                    onClick={editor.openCommands}
                  />
                </Show>
                <Show when={editor.hasHistory()}>
                  <IconButton
                    icon={<Icon name="clock" />}
                    variant="ghost-muted"
                    aria-label={language.t("ui.promptInput.history")}
                    title={language.t("ui.promptInput.history")}
                    disabled={s.sending && !s.submitting}
                    onClick={editor.openHistory}
                  />
                </Show>
                <SendControls
                  chat={chat}
                  onSteer={() => editor.submit({ alternate: true })}
                  connectProvider={() => navigation.openPage("Providers", "", "composer")}
                />
              </Show>
            }
            labels={{
              prompt: language.t("prompt.message.aria"),
              empty:
                (editor.state.popover.type === "command-inline" || editor.state.popover.type === "command-menu"
                  ? slash.unavailable(editor.state.popover.query)
                  : undefined) ??
                language.t(
                  editor.sessionSearchStatus() === "loading"
                    ? "common.loading"
                    : editor.sessionSearchStatus() === "failed"
                      ? "prompt.suggestions.loadFailed"
                      : "ui.promptInput.noMatchingItems",
                ),
              send: language.t(
                queue.edit()
                  ? "common.save"
                  : s.snapshot.detail?.active
                    ? settings.general.followUpBehavior() === "queue"
                      ? "chat.queue"
                      : "chat.steer"
                    : "ui.promptInput.send",
              ),
            }}
          />
        </div>
      </Management>
    </div>
  )
  return (
    <div class="relative flex h-full min-w-0 text-v2-text-text-base">
      <SessionReferenceProvider chat={chat}>{transcript()}</SessionReferenceProvider>
      <Show when={browser.open() && !navigation.page() && browser.api}>
        {(api) => (
          <BrowserPane
            api={api()}
            state={browser.state()}
            width={browser.width()}
            resize={browser.resize}
            close={browser.toggle}
          />
        )}
      </Show>
    </div>
  )
}
