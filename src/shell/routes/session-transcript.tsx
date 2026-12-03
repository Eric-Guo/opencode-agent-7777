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
import { createSessionReferenceLookup, referenceAvailable, referenceRemoved } from "./session-reference-lookup"

type Lookup = ReturnType<typeof createSessionReferenceLookup>
type Target = {
  parent: SessionRuntime
  sessionID: string
  kind: "child" | "reference"
  ancestors: readonly string[]
  lookup: Lookup
  signal: AbortSignal
}

export function useSessionTranscripts(parent: Accessor<SessionRuntime | undefined>, ancestors: readonly string[] = []) {
  const dialog = useDialog()
  const directory = createMemo(() => {
    const runtime = parent()
    return runtime?.data.session.get(runtime.id)?.location.directory
  })
  const lookup = createMemo(() => {
    const runtime = parent()
    const root = directory()
    return runtime && root ? createSessionReferenceLookup(runtime, root) : undefined
  })
  let opened = false

  function open(kind: Target["kind"], sessionID: string) {
    const origin = parent()
    const references = lookup()
    if (
      !origin ||
      !references ||
      references.signal.aborted ||
      !sessionID ||
      sessionID === origin.id ||
      ancestors.includes(sessionID) ||
      opened ||
      dialog.closing
    )
      return
    const id = uuid()
    opened = true
    const owner = new AbortController()
    const signal = AbortSignal.any([owner.signal, references.signal])
    const close = () => dialog.close(id)
    references.signal.addEventListener("abort", close, { once: true })
    void dialog.push(
      () => (
        <SessionTranscriptDialog
          parent={origin}
          sessionID={sessionID}
          kind={kind}
          ancestors={[...ancestors, origin.id]}
          lookup={references}
          signal={signal}
        />
      ),
      () => {
        opened = false
        references.signal.removeEventListener("abort", close)
        owner.abort()
      },
      id,
      references.signal,
    )
  }
  return {
    child: (id: string) => open("child", id),
    reference: (id: string) => open("reference", id),
    title: (id: string) => (id === parent()?.id || ancestors.includes(id) ? undefined : lookup()?.title(id)),
  }
}

// Retry removes the focused button as loading starts. Keep Escape and keyboard navigation in the dialog.
function retryRead(read: () => void) {
  document.activeElement?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true })
  read()
}

function SessionTranscriptDialog(props: Target) {
  const language = useLanguage()
  const [missing, setMissing] = createSignal(false)
  const [title, setTitle] = createSignal<string>()
  const unavailable = () => {
    setMissing(true)
    if (props.kind === "reference") props.lookup.unavailable(props.sessionID)
  }
  const unavailableText = () =>
    language.t(props.kind === "child" ? "session.child.unavailable" : "session.reference.unavailable")
  const [lookup, { refetch }] = createResource(async () => {
    try {
      const session = await bounded(
        (signal) => props.parent.api.session.get({ sessionID: props.sessionID }, { signal }),
        {
          signal: props.signal,
        },
      )
      if (props.signal.aborted) return {}
      if (
        props.kind === "reference"
          ? referenceAvailable(session, props.sessionID, props.lookup.directory)
          : session?.id === props.sessionID && session.parentID === props.parent.id
      )
        return { session }
    } catch (error) {
      if (!isSessionNotFoundError(error, props.sessionID)) return { error: readableError(error) }
    }
    if (!props.signal.aborted) unavailable()
    return {}
  })
  // Deletion also wins over an earlier metadata read that is still in flight.
  onCleanup(
    sessionEvents.listen((event) => {
      if (!("sessionID" in event.data) || event.data.sessionID !== props.sessionID) return
      if (
        event.type === "session.deleted" ||
        (props.kind === "reference" && referenceRemoved(event, props.lookup.directory))
      )
        unavailable()
    }),
  )
  return (
    <Dialog containerClass="!h-[min(80vh,900px)] !w-[min(calc(100vw_-_16px),960px)]">
      <DialogHeader>
        <DialogTitleGroup
          title={language.t(props.kind === "child" ? "session.child.transcript" : "session.reference.transcript")}
          description={missing() ? undefined : title()}
        />
      </DialogHeader>
      <DialogBody class="min-h-0 flex-1 overflow-auto">
        <Switch>
          <Match when={missing()}>
            <p role="status">{unavailableText()}</p>
          </Match>
          <Match when={lookup.loading}>
            <p role="status">{language.t("common.loading")}</p>
          </Match>
          <Match when={lookup()?.error}>
            {(error) => <ErrorBanner error={error()} retry={() => retryRead(refetch)} />}
          </Match>
          <Match when={lookup()?.session} keyed>
            {(session) => (
              <TranscriptTimeline {...props} session={session} onTitle={setTitle} unavailable={unavailable} />
            )}
          </Match>
          <Match when={true}>
            <p role="status">{unavailableText()}</p>
          </Match>
        </Switch>
      </DialogBody>
    </Dialog>
  )
}

function TranscriptTimeline(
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
  const transcript = createSessionRuntime({
    client: props.parent.api,
    session: props.session,
    error: failed,
    historyError: (failure) => (failure ? failed(failure.error) : setError("")),
  })
  const dispose = () => transcript.dispose()
  props.signal.addEventListener("abort", dispose, { once: true })
  onCleanup(() => {
    props.signal.removeEventListener("abort", dispose)
    dispose()
  })
  const refresh = () => {
    void transcript.refreshMessages().catch(() => {})
    const revision = transcript.statusRevision()
    void bounded((signal) => transcript.api.session.active({ signal }), { signal: transcript.signal }).then(
      (active) => {
        if (transcript.alive() && transcript.statusRevision() === revision)
          transcript.setStatus({ type: active[transcript.id] ? "busy" : "idle" })
      },
      () => {},
    )
  }
  onCleanup(
    sessionEvents.listen((event) => {
      if (!transcript.alive()) return
      if (event.type === "server.connected") {
        transcript.shells()?.refresh()
        transcript.data.session.invalidate(transcript.id)
        void transcript.data.session.sync(transcript.id).then(() => {
          if (!transcript.alive()) return
          if (
            props.kind === "reference" &&
            !referenceAvailable(transcript.data.session.get(transcript.id), transcript.id, props.lookup.directory)
          )
            return props.unavailable()
          refresh()
        }, failed)
        return
      }
      if (event.type.startsWith("shell.") || ("sessionID" in event.data && event.data.sessionID === transcript.id))
        transcript.apply(event)
    }),
  )
  refresh()
  const view = createMemo(transcript.view)
  const data = createSessionTimelineData(
    () => view().session,
    () => view().sessionStatus,
  )
  createEffect(() => props.onTitle(view().session?.title))
  const timeline = createCompactTimelineModel({
    sessionID: () => transcript.id,
    messages: () => view().sessionMessages,
    loading: () => view().messagesLoading,
    revertMessageID: () => view().session?.revert?.messageID,
    status: () => view().sessionStatus,
  })
  const transcripts = useSessionTranscripts(() => transcript, props.ancestors)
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
        <Show when={transcript.shells()} keyed>
          {(shells) => (
            <SessionUIProvider
              runtime={transcript}
              directory={view().session?.location.directory ?? props.session.location.directory}
              sessionID={transcript.id}
              data={data()}
              onNavigateToSession={transcripts.child}
              references={transcripts}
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
