import type { SessionInfo } from "@opencode/client/promise"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { uuid } from "@opencode/util/uuid"
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  Match,
  onCleanup,
  Show,
  Switch,
  type Accessor,
} from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { isSessionNotFoundError } from "@/runtime/server/errors"
import { bounded } from "@/runtime/server/operation"
import { createSessionRuntime, type SessionRuntime } from "@/runtime/server/runtime"
import { sessionEvents } from "@/runtime/server/sync-session-compact"
import { CompactMessageTimeline } from "@/session/timeline/message-timeline-compact"
import { createCompactTimelineModel } from "@/session/timeline/model-compact"
import { useSettings } from "@/settings/model"
import { ErrorBanner } from "@/shell/errors/banner-compact"
import { readableError } from "@/shell/errors/readable"
import { createSessionTimelineData, SessionUIProvider } from "./session-ui-provider"

type Target = { parent: SessionRuntime; sessionID: string; signal: AbortSignal }

export function useSubagentTranscript(parent: Accessor<SessionRuntime | undefined>) {
  const dialog = useDialog()
  return (sessionID: string) => {
    const origin = parent()
    if (!origin?.alive() || !sessionID || sessionID === origin.id || dialog.closing) return
    const id = uuid()
    const owner = new AbortController()
    const close = () => dialog.close(id)
    origin.signal.addEventListener("abort", close, { once: true })
    void dialog.push(
      () => <SubagentTranscriptDialog parent={origin} sessionID={sessionID} signal={owner.signal} />,
      () => {
        origin.signal.removeEventListener("abort", close)
        owner.abort()
      },
      id,
      origin.signal,
    )
  }
}

// Retry removes the focused button as loading starts. Keep Escape and keyboard navigation in the dialog.
function retryRead(read: () => void) {
  document.activeElement?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true })
  read()
}

function SubagentTranscriptDialog(props: Target) {
  const language = useLanguage()
  const [missing, setMissing] = createSignal(false)
  const [title, setTitle] = createSignal<string>()
  const [lookup, { refetch }] = createResource(async () => {
    try {
      const session = await bounded(
        (signal) => props.parent.api.session.get({ sessionID: props.sessionID }, { signal }),
        {
          signal: props.signal,
        },
      )
      if (!props.signal.aborted && session?.id === props.sessionID && session.parentID === props.parent.id)
        return { session }
    } catch (error) {
      if (!isSessionNotFoundError(error, props.sessionID)) return { error: readableError(error) }
    }
    return {}
  })
  // Deletion also wins over an earlier metadata read that is still in flight.
  onCleanup(
    sessionEvents.listen((event) => {
      if (event.type === "session.deleted" && event.data.sessionID === props.sessionID) setMissing(true)
    }),
  )
  return (
    <Dialog containerClass="!h-[min(80vh,900px)] !w-[min(calc(100vw_-_16px),960px)]">
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("session.child.transcript")}
          description={missing() ? undefined : title()}
        />
      </DialogHeader>
      <DialogBody class="min-h-0 flex-1 overflow-auto">
        <Switch>
          <Match when={missing()}>
            <p role="status">{language.t("session.child.unavailable")}</p>
          </Match>
          <Match when={lookup.loading}>
            <p role="status">{language.t("common.loading")}</p>
          </Match>
          <Match when={lookup()?.error}>
            {(error) => <ErrorBanner error={error()} retry={() => retryRead(refetch)} />}
          </Match>
          <Match when={lookup()?.session} keyed>
            {(session) => (
              <ChildTimeline {...props} session={session} onTitle={setTitle} unavailable={() => setMissing(true)} />
            )}
          </Match>
          <Match when={true}>
            <p role="status">{language.t("session.child.unavailable")}</p>
          </Match>
        </Switch>
      </DialogBody>
    </Dialog>
  )
}

function ChildTimeline(
  props: Target & { session: SessionInfo; onTitle: (title?: string) => void; unavailable: () => void },
) {
  const language = useLanguage()
  const settings = useSettings()
  const [error, setError] = createSignal("")
  const failed = (cause: unknown) => {
    if (props.signal.aborted) return
    if (isSessionNotFoundError(cause, props.sessionID)) props.unavailable()
    else setError(readableError(cause))
  }
  const child = createSessionRuntime({
    client: props.parent.api,
    session: props.session,
    error: failed,
    historyError: (failure) => (failure ? failed(failure.error) : setError("")),
  })
  const dispose = () => child.dispose()
  props.signal.addEventListener("abort", dispose, { once: true })
  onCleanup(() => {
    props.signal.removeEventListener("abort", dispose)
    dispose()
  })
  const refresh = () => {
    void child.refreshMessages().catch(() => {})
    const revision = child.statusRevision()
    void bounded((signal) => child.api.session.active({ signal }), { signal: child.signal }).then(
      (active) => {
        if (child.alive() && child.statusRevision() === revision)
          child.setStatus({ type: active[child.id] ? "busy" : "idle" })
      },
      () => {},
    )
  }
  onCleanup(
    sessionEvents.listen((event) => {
      if (!child.alive()) return
      if (event.type === "server.connected") {
        child.shells()?.refresh()
        child.data.session.invalidate(child.id)
        void child.data.session.sync(child.id).then(() => {
          if (child.alive()) refresh()
        }, failed)
        return
      }
      if (event.type.startsWith("shell.") || ("sessionID" in event.data && event.data.sessionID === child.id))
        child.apply(event)
    }),
  )
  refresh()
  const view = createMemo(child.view)
  const data = createSessionTimelineData(
    () => view().session,
    () => view().sessionStatus,
  )
  createEffect(() => props.onTitle(view().session?.title))
  const timeline = createCompactTimelineModel({
    sessionID: () => child.id,
    messages: () => view().sessionMessages,
    loading: () => view().messagesLoading,
    revertMessageID: () => view().session?.revert?.messageID,
    status: () => view().sessionStatus,
  })
  const openSubagent = useSubagentTranscript(() => child)
  return (
    <>
      <Show when={error()}>{(message) => <ErrorBanner error={message()} retry={() => retryRead(refresh)} />}</Show>
      <Show
        when={timeline.visibleMessages().length}
        fallback={
          <Show when={!error()}>
            <p role="status">{language.t(view().messagesLoading ? "common.loading" : "context.noMessages")}</p>
          </Show>
        }
      >
        <Show when={child.shells()} keyed>
          {(shells) => (
            <SessionUIProvider
              runtime={child}
              directory={view().session?.location.directory ?? props.session.location.directory}
              sessionID={child.id}
              data={data()}
              onNavigateToSession={openSubagent}
              shellRunning={shells.running}
              shellOutput={shells.output}
            >
              <CompactMessageTimeline
                document={timeline.document()}
                showReasoningSummaries={settings.general.showReasoningSummaries()}
                shellToolDefaultOpen={settings.general.shellToolPartsExpanded()}
                editToolDefaultOpen={settings.general.editToolPartsExpanded()}
              />
            </SessionUIProvider>
          )}
        </Show>
      </Show>
    </>
  )
}
