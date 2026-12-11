import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Match, Show, Switch, type JSX } from "solid-js"
import { ModuleContext } from "@/management/context"
import type { ChatController } from "@/nexus/controller"
import { useLanguage } from "@/runtime/i18n/language"
import { openScopedDialog } from "@/shell/commands/scoped-dialog"
import { ErrorBanner } from "@/shell/errors/banner-compact"
import { NexusMessageTimeline, SessionReferenceProvider } from "./session-ui-provider"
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
  return (
    <Dialog containerClass="!h-[min(80vh,900px)] !w-[min(calc(100vw_-_16px),960px)]">
      <DialogHeader>
        <DialogTitleGroup
          title={language.t(props.child ? "session.child.transcript" : "session.reference.transcript")}
          description={s.hydrated ? s.snapshot.detail?.title : undefined}
        />
      </DialogHeader>
      <DialogBody class="min-h-0 flex-1 overflow-auto">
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
            <Show when={document().messages.length} fallback={<p role="status">{language.t("context.noMessages")}</p>}>
              <ModuleContext.Provider value={undefined}>
                <SessionReferenceProvider chat={chat} ancestors={props.ancestors}>
                  <NexusMessageTimeline chat={chat} document={document()} ancestors={props.ancestors} />
                </SessionReferenceProvider>
              </ModuleContext.Provider>
            </Show>
          </Match>
        </Switch>
      </DialogBody>
    </Dialog>
  )
}
