import type { SessionMessageUser } from "@opencode/client/promise"
import type { MessagePickerInput, MessagePickerRow } from "@opencode/session-ui/message-picker"
import { readPromptPresentation } from "@opencode/session-ui/presentation"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { SearchHighlight, SearchList } from "@opencode/ui/search-list"
import { createMemo, createSignal, onCleanup, type Accessor } from "solid-js"
import { useLanguage, type TranslationKey } from "@/runtime/i18n/language"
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
  messages: readonly SessionMessageUser[]
  onSelect: (id: string) => void
  close: () => void
  active: () => boolean
}) {
  const language = useLanguage()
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
            if (!props.active()) return
            props.close()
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

export function useMessagePicker<Row>(
  owner: Accessor<unknown>,
  messages: Accessor<readonly SessionMessageUser[]>,
  onSelect: (id: string) => void,
  options: MessagePickerOptions<Row>,
) {
  const dialog = useDialog()
  const lifetime = createMemo(() => {
    if (!owner()) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    return controller.signal
  })
  return () => {
    const signal = lifetime()
    if (!signal) return
    void openScopedDialog(dialog, {
      signal,
      render: (layer) => (
        <MessagePicker
          options={options}
          messages={messages()}
          active={() => layer.active() && !dialog.closing}
          close={layer.close}
          onSelect={(messageID) => {
            if (!signal.aborted) onSelect(messageID)
          }}
        />
      ),
    })
  }
}
