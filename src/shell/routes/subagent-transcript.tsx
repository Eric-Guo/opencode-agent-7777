import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { uuid } from "@opencode/util/uuid"
import { createEffect, createMemo, Match, Show, Switch, type JSX } from "solid-js"
import { ModuleContext } from "@/management/context"
import { createChatController, type ChatController } from "@/nexus/controller"
import { timeline } from "@/nexus/timeline"
import { ChatTranscript } from "@/nexus/transcript"
import { useLanguage } from "@/runtime/i18n/language"
import { ErrorBanner } from "@/shell/errors/banner-compact"
import { SessionUIProvider } from "./session-ui-provider"

export function SubagentTranscriptButton(props: { chat: ChatController; child: string; children?: JSX.Element }) {
  const dialog = useDialog()
  const language = useLanguage()
  function open() {
    const parent = props.chat
    const connection = parent.s.connection
    const childID = props.child
    const parentID = parent.s.id
    const signal = parent.selectionSignal()
    if (
      !connection ||
      !parentID ||
      !childID ||
      parentID === childID ||
      parent.s.accessDenied ||
      signal.aborted ||
      dialog.closing
    )
      return
    const id = uuid()
    const close = () => dialog.close(id)
    const child = createChatController()
    signal.addEventListener("abort", close, { once: true })
    void dialog.push(
      () => {
        child.observeChild(connection, parentID, childID)
        createEffect(() => {
          if (parent.s.accessDenied) close()
        })
        return <SubagentTranscript chat={child} />
      },
      () => {
        signal.removeEventListener("abort", close)
        child.close()
      },
      id,
      signal,
    )
  }
  return <Button onClick={open}>{props.children ?? language.t("session.child.transcript")}</Button>
}

function SubagentTranscript(props: { chat: ChatController }) {
  const chat = props.chat
  const s = chat.s
  const language = useLanguage()
  const doc = createMemo(() => timeline(s.id, s.snapshot, s.live, s.connection))
  return (
    <Dialog containerClass="!h-[min(80vh,900px)] !w-[min(calc(100vw_-_16px),960px)]">
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("session.child.transcript")}
          description={s.hydrated ? s.snapshot.detail?.title : undefined}
        />
      </DialogHeader>
      <DialogBody class="min-h-0 flex-1 overflow-auto">
        <Switch>
          <Match when={s.accessDenied}>
            <p role="status">{language.t("session.child.unavailable")}</p>
          </Match>
          <Match when={s.error}>{(error) => <ErrorBanner error={error()} retry={() => void chat.refresh()} />}</Match>
          <Match when={!s.hydrated}>
            <p role="status">{language.t("common.loading")}</p>
          </Match>
          <Match when={true}>
            <Show when={doc().messages.length} fallback={<p role="status">{language.t("context.noMessages")}</p>}>
              <ModuleContext.Provider value={undefined}>
                <SessionUIProvider
                  directory=""
                  data={{ session: [], session_status: { [s.id]: doc().status }, session_diff: {} }}
                >
                  <ChatTranscript chat={chat} document={doc()} />
                </SessionUIProvider>
              </ModuleContext.Provider>
            </Show>
          </Match>
        </Switch>
      </DialogBody>
    </Dialog>
  )
}
