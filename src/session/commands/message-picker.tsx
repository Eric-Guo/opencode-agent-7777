import type { SessionMessageInfo, SessionMessageUser } from "@opencode/client/promise"
import type { MessagePickerInput, MessagePickerRow } from "@opencode/session-ui/message-picker"
import { readPromptPresentation } from "@opencode/session-ui/presentation"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { SearchHighlight, SearchList } from "@opencode/ui/search-list"
import { createMemo, createSignal } from "solid-js"
import { useLanguage, type TranslationKey } from "@/runtime/i18n/language"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { selectDeliveredPrompts } from "@/session/session-domain"
import { openScopedDialog } from "@/shell/commands/scoped-dialog"

type MessagePickerOptions<Row> = {
  title: TranslationKey
  empty: TranslationKey
  noMatches: TranslationKey
  rows: (messages: readonly MessagePickerInput[], attachment: string) => readonly Row[]
  match: (rows: readonly Row[], query: string) => MessagePickerRow[]
}

function MessagePicker<Row>(props: {
  options: MessagePickerOptions<Row>
  messages: SessionMessageUser[]
  onSelect: (id: string) => void
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const title = () => language.t(props.options.title)
  const [query, setQuery] = createSignal("")
  const rows = createMemo(() => {
    const messages = props.messages.map((message) => ({
      message,
      presentation: readPromptPresentation(message.metadata),
    }))
    return props.options.rows(messages, language.t("ui.message.attachment.alt"))
  })
  const matches = createMemo(() => props.options.match(rows(), query()))
  return (
    <Dialog fit>
      <DialogHeader>
        <DialogTitleGroup title={title()} />
      </DialogHeader>
      <DialogBody class="min-h-0 !p-0">
        <SearchList
          items={matches()}
          key={(row) => row.id}
          query={query()}
          onQuery={setQuery}
          placeholder={language.t("common.search.placeholder")}
          label={title()}
          empty={language.t(rows().length ? props.options.noMatches : props.options.empty)}
          onSelect={(row) => {
            if (dialog.closing) return
            dialog.close()
            props.onSelect(row.id)
          }}
        >
          {(row, attrs) => (
            <button type="button" tabIndex={-1} {...attrs}>
              <span class="truncate" dir="auto">
                <SearchHighlight text={row().label} />
              </span>
            </button>
          )}
        </SearchList>
      </DialogBody>
    </Dialog>
  )
}

// Both actions apply only to delivered user prompts in the currently projected timeline.
export function useMessagePicker<Row>(
  visibleMessages: () => readonly SessionMessageInfo[],
  options: MessagePickerOptions<Row>,
) {
  const dialog = useDialog()
  return (runtime: SessionRuntime, onSelect: (id: string) => void, signal = runtime.signal) => {
    void openScopedDialog(dialog, {
      signal,
      render: () => (
        <MessagePicker
          options={options}
          messages={selectDeliveredPrompts(visibleMessages(), runtime)}
          onSelect={(messageID) => {
            if (!signal.aborted) onSelect(messageID)
          }}
        />
      ),
    })
  }
}
