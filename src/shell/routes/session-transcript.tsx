import { makeEventListener } from "@solid-primitives/event-listener"
import { createEffect, onMount, Match, Show, Switch, type JSX } from "solid-js"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { createTranscriptSearch } from "@/session/timeline/search-controller"
import { usesMacShortcuts } from "@/runtime/platform/keyboard"
import { ownsTimelineNavigation, timelineNavigationKey } from "@/session/timeline/navigation-keys"
import { TimelineSearchBar, TimelineSearchTrigger } from "@/session/timeline/search-bar"
import { ModuleContext } from "@/management/context"
import type { ChatController } from "@/nexus/controller"
import { useLanguage } from "@/runtime/i18n/language"
import { openScopedDialog } from "@/shell/commands/scoped-dialog"
import { ErrorBanner } from "@/shell/errors/banner-compact"
import { NexusMessageTimeline } from "@/session/timeline/message-timeline"
import { SessionReferenceProvider } from "./session-ui-provider"
import { createSessionTranscriptModel, sessionTranscriptTarget } from "./session-transcript-model"

export function useSessionTranscript(chat: ChatController, ancestors?: readonly string[]) {
  const dialog = useDialog()
  return (id: string, child?: boolean, onUnavailable?: VoidFunction) => {
    const target = sessionTranscriptTarget(chat, id, child, ancestors)
    if (!target || dialog.closing) return
    void openScopedDialog(dialog, {
      signal: target.signal,
      mode: "push",
      render: ({ close }) => {
        const model = createSessionTranscriptModel(target, close, onUnavailable)
        return <SessionTranscript model={model} child={child} ancestors={target.ancestors} />
      },
    })
  }
}

export function TranscriptButton(props: {
  chat: ChatController
  id: string
  child?: boolean
  ancestors?: readonly string[]
  children?: JSX.Element
}) {
  const language = useLanguage()
  const open = useSessionTranscript(props.chat, props.ancestors)
  return (
    <Button onClick={() => open(props.id, props.child)}>
      {props.children ?? language.t(props.child ? "session.child.transcript" : "session.reference.transcript")}
    </Button>
  )
}

function SessionTranscript(props: {
  model: ReturnType<typeof createSessionTranscriptModel>
  child?: boolean
  ancestors: string[]
}) {
  const { chat, document } = props.model
  const s = chat.s
  const language = useLanguage()
  let viewport!: HTMLDivElement
  const search = createTranscriptSearch({ viewport: () => viewport })
  const available = () => s.hydrated && !s.accessDenied && !s.error && document().messages.length > 0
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
  return (
    <Dialog containerClass="!h-[min(80vh,900px)] !w-[min(calc(100vw_-_16px),960px)]">
      <DialogHeader>
        <DialogTitleGroup
          title={language.t(props.child ? "session.child.transcript" : "session.reference.transcript")}
          description={s.hydrated ? s.snapshot.detail?.title : undefined}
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
            <Match when={s.accessDenied}>
              <p role="status">
                {language.t(props.child ? "session.child.unavailable" : "session.reference.unavailable")}
              </p>
            </Match>
            <Match when={s.error}>{(error) => <ErrorBanner error={error()} retry={() => void chat.refresh()} />}</Match>
            <Match when={!s.hydrated}>
              <p role="status">{language.t("common.loading")}</p>
            </Match>
            <Match when={true}>
              <Show
                when={document().messages.length}
                fallback={<p role="status">{language.t("context.noMessages")}</p>}
              >
                <ModuleContext.Provider value={undefined}>
                  <SessionReferenceProvider chat={chat} ancestors={props.ancestors}>
                    <NexusMessageTimeline chat={chat} document={document()} ancestors={props.ancestors} />
                  </SessionReferenceProvider>
                </ModuleContext.Provider>
              </Show>
            </Match>
          </Switch>
        </div>
      </DialogBody>
    </Dialog>
  )
}
