import type { SessionMessageInfo } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Menu } from "@opencode/ui/menu"
import { getFilename } from "@opencode/util/path"
import { createMemo, For, Show } from "solid-js"
import { prompt } from "@/composer/persistence-singleton"
import { useLanguage } from "@/runtime/i18n/language"
import { decode64, inlineBase64 } from "@/runtime/persistence/base64"
import { currentRuntime, state } from "@/runtime/server/session-store-compact"
import { MinutesPreview } from "./minutes-preview"
import type { SessionComposerController } from "./controller"

// The recorder calls the tool directly. A model processing an MP3 calls it inside execute.
function latestMeeting(messages: readonly SessionMessageInfo[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.type !== "assistant") continue
    for (const part of message.content.toReversed()) {
      if (part.type !== "tool" || part.state.status !== "completed") continue
      const calls = part.state.metadata?.toolCalls
      const called = (name: string) =>
        part.name === name ||
        (part.name === "execute" &&
          Array.isArray(calls) &&
          calls.some(
            (call) =>
              call &&
              typeof call === "object" &&
              "tool" in call &&
              call.tool === name &&
              "status" in call &&
              call.status === "completed",
          ))
      if (called("edit_html")) {
        const file = part.state.content.findLast((item) => item.type === "file" && item.mime === "text/html")
        if (file?.type !== "file") continue
        const html = decode64(inlineBase64(file.uri))
        // A separate create_slides call can attach an unfinished template before it is filled.
        if (!html || /\{\{[^{}]+\}\}/.test(html)) continue
        return { minutes: { name: getFilename(file.name ?? "") || "minutes.html", html } }
      }
      if (called("audio_transcriptions")) {
        if (part.state.content.some((item) => item.type === "text" && item.text.trim())) return { minutes: undefined }
        return
      }
    }
  }
}

const layouts = ["A", "B", "C"] as const
const followUps = ["verify", "actions", "packages"] as const

export function MeetingActions(props: { model: SessionComposerController }) {
  const language = useLanguage()
  const composer = props.model.composer
  const ready = () =>
    currentRuntime()?.alive() &&
    !state.session?.parentID &&
    !state.recentSessionSwitchingID &&
    !composer.disabled() &&
    !props.model.queue.editing() &&
    composer.mode() === "normal" &&
    !state.submitting &&
    state.sessionStatus.type === "idle"
  const meeting = createMemo(() => ready() && latestMeeting(props.model.visibleMessages()))

  // Never send existing draft text, files or comments on behalf of a shortcut.
  const request = (text: string) => {
    if (!ready() || composer.preparingAttachments()) return
    const review = prompt.dirty()
    composer.appendSuggestion(text)
    if (!review && composer.canSubmit()) composer.submit()
  }

  return (
    <Show when={meeting()}>
      {(result) => (
        <div class="mx-auto mb-2 flex max-w-[1120px] flex-wrap items-center gap-2">
          <Show
            when={result().minutes}
            keyed
            fallback={
              <Button
                size="small"
                icon="checklist"
                disabled={composer.preparingAttachments()}
                onClick={() => request(language.t("meeting.generate.prompt"))}
              >
                {language.t("meeting.generate")}
              </Button>
            }
          >
            {(file) => (
              <>
                <MinutesPreview {...file} />
                <For each={followUps}>
                  {(action) => (
                    <Button
                      size="small"
                      variant="ghost"
                      disabled={composer.preparingAttachments()}
                      onClick={() => request(language.t(`meeting.${action}.prompt`))}
                    >
                      {language.t(`meeting.${action}`)}
                    </Button>
                  )}
                </For>
                <Menu placement="top-start" gutter={4}>
                  <Menu.Trigger as={Button} size="small" variant="ghost" disabled={composer.preparingAttachments()}>
                    {language.t("meeting.layout")}
                    <Icon name="chevron-down" size="small" />
                  </Menu.Trigger>
                  <Menu.Portal>
                    <Menu.Content data-owns-escape>
                      <For each={layouts}>
                        {(layout) => (
                          <Menu.Item onSelect={() => request(language.t("meeting.layout.prompt", { layout }))}>
                            {language.t(`meeting.layout.${layout}`)}
                          </Menu.Item>
                        )}
                      </For>
                    </Menu.Content>
                  </Menu.Portal>
                </Menu>
              </>
            )}
          </Show>
        </div>
      )}
    </Show>
  )
}
