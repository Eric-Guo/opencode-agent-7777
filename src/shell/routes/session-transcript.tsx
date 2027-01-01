import type { SessionInfo } from "@opencode/client/promise"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { makeEventListener } from "@solid-primitives/event-listener"
import { createEffect, createMemo, createSignal, Match, onMount, Show, Switch, type Accessor } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { usesMacShortcuts } from "@/runtime/platform/keyboard"
import type { SessionDraft } from "@/new-session/draft"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { RuntimeMessageTimeline } from "@/session/timeline/message-timeline"
import { createCompactTimelineModel } from "@/session/timeline/model-compact"
import { ownsTimelineNavigation, timelineNavigationKey } from "@/session/timeline/navigation-keys"
import { TimelineSearchBar, TimelineSearchTrigger } from "@/session/timeline/search-bar"
import { createTranscriptSearch } from "@/session/timeline/search-controller"
import { openScopedDialog } from "@/shell/commands/scoped-dialog"
import { ErrorBanner } from "@/shell/errors/banner-compact"
import { createSessionReferenceLookup } from "./session-reference-lookup"
import {
  createSessionTranscriptLookup,
  createSessionTranscriptReader,
  type SessionTranscriptTarget,
} from "./session-transcript-model"
import { SessionReferenceProvider } from "./session-ui-provider"

type Target = SessionTranscriptTarget & { ancestors: readonly string[] }

export function useSessionTranscripts(
  parent: Accessor<SessionRuntime | SessionDraft | undefined>,
  ancestors: readonly string[] = [],
) {
  const dialog = useDialog()
  const parentID = () => {
    const runtime = parent()
    return runtime && "id" in runtime ? runtime.id : undefined
  }
  const directory = createMemo(() => {
    const runtime = parent()
    if (!runtime) return
    return "id" in runtime ? runtime.data.session.get(runtime.id)?.location.directory : runtime.directory
  })
  const lookup = createMemo(() => {
    const runtime = parent()
    const root = directory()
    return runtime && root ? createSessionReferenceLookup(runtime, root) : undefined
  })
  let opened = false

  function open(kind: Target["kind"], sessionID: string) {
    const origin = parent()
    const id = parentID()
    const references = lookup()
    if (
      !origin ||
      !references ||
      references.signal.aborted ||
      !sessionID ||
      (kind === "child" && !id) ||
      sessionID === id ||
      ancestors.includes(sessionID) ||
      opened ||
      dialog.closing
    )
      return
    opened = true
    const owner = new AbortController()
    const signal = AbortSignal.any([owner.signal, references.signal])
    void openScopedDialog(dialog, {
      signal: references.signal,
      mode: "push",
      render: () => (
        <SessionTranscriptDialog
          api={origin.api}
          parentID={id}
          sessionID={sessionID}
          kind={kind}
          ancestors={id ? [...ancestors, id] : ancestors}
          lookup={references}
          signal={signal}
        />
      ),
      onClose: () => {
        opened = false
        owner.abort()
      },
    })
  }
  return {
    child: (id: string) => open("child", id),
    reference: (id: string) => open("reference", id),
    title: (id: string) => (id === parentID() || ancestors.includes(id) ? undefined : lookup()?.title(id)),
    lookup,
  }
}

// Retry removes the focused button as loading starts. Keep Escape and keyboard navigation in the dialog.
function retryRead(read: () => void) {
  document.activeElement?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true })
  read()
}

function SessionTranscriptDialog(props: Target) {
  const language = useLanguage()
  const { result, refetch, missing, unavailable } = createSessionTranscriptLookup(props)
  const [title, setTitle] = createSignal<string>()
  let viewport!: HTMLDivElement
  const search = createTranscriptSearch({ viewport: () => viewport })
  const available = () => !missing() && !result.loading && !!result()?.session
  createEffect(() => {
    if (!available()) search.close(false)
  })
  onMount(() => {
    // The public dialog initially focuses its content, before any rows receive focus.
    const root = viewport.closest<HTMLElement>('[role="dialog"]')
    if (!root) return
    makeEventListener(root, "keydown", (event) => {
      if (timelineNavigationKey(event, usesMacShortcuts()) !== "find") return
      if (!available() || !ownsTimelineNavigation(event, root, viewport)) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) search.open(event.target as HTMLElement)
    })
  })
  const unavailableText = () =>
    language.t(props.kind === "child" ? "session.child.unavailable" : "session.reference.unavailable")
  return (
    <Dialog containerClass="!h-[min(80vh,900px)] !w-[min(calc(100vw_-_16px),960px)]">
      <DialogHeader>
        <DialogTitleGroup
          title={language.t(props.kind === "child" ? "session.child.transcript" : "session.reference.transcript")}
          description={missing() ? undefined : title()}
        />
        <Show when={available()}>
          <div class="me-2">
            <TimelineSearchTrigger controller={search} />
          </div>
        </Show>
      </DialogHeader>
      <DialogBody class="min-h-0 flex-1">
        <TimelineSearchBar controller={search} class="px-4 pb-2" />
        <div ref={viewport} data-scrollable class="min-h-0 flex-1 overflow-auto" tabIndex={0}>
          <Switch>
            <Match when={missing()}>
              <p role="status">{unavailableText()}</p>
            </Match>
            <Match when={result.loading}>
              <p role="status">{language.t("common.loading")}</p>
            </Match>
            <Match when={result()?.error}>
              {(error) => <ErrorBanner error={error()} retry={() => retryRead(refetch)} />}
            </Match>
            <Match when={result()?.session} keyed>
              {(session) => (
                <TranscriptTimeline {...props} session={session} onTitle={setTitle} unavailable={unavailable} />
              )}
            </Match>
            <Match when={true}>
              <p role="status">{unavailableText()}</p>
            </Match>
          </Switch>
        </div>
      </DialogBody>
    </Dialog>
  )
}

function TranscriptTimeline(
  props: Target & { session: SessionInfo; onTitle: (title?: string) => void; unavailable: () => void },
) {
  const language = useLanguage()
  const { runtime: transcript, view, error, refresh } = createSessionTranscriptReader(props)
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
    <SessionReferenceProvider references={transcripts}>
      <Show when={error()}>{(message) => <ErrorBanner error={message()} retry={() => retryRead(refresh)} />}</Show>
      <Show
        when={timeline.visibleMessages().length}
        fallback={
          <Show when={!error()}>
            <p role="status">{language.t(view().messagesLoading ? "common.loading" : "context.noMessages")}</p>
          </Show>
        }
      >
        <RuntimeMessageTimeline
          runtime={transcript}
          session={view().session}
          fallbackDirectory={props.session.location.directory}
          document={timeline.document()}
          onNavigateToSession={transcripts.child}
        />
      </Show>
    </SessionReferenceProvider>
  )
}
