import type { SessionMessageUser } from "@opencode/client/promise"
import { Select } from "@opencode/ui/select"
import { createMemo } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { messagePickerLabel } from "@/session/commands/message-picker-rows"

type PromptOption = { id: string; label: string }

function PromptSelect(props: {
  label: string
  options: PromptOption[]
  current: string
  onSelect: (id: string) => void
}) {
  return (
    <div class="grid min-w-0 gap-1">
      <span class="text-12-regular text-text-weak">{props.label}</span>
      <Select
        class="!w-full !min-w-0"
        appearance="small"
        options={props.options}
        current={props.options.find((option) => option.id === props.current)}
        label={(option) => option.label}
        value={(option) => option.id}
        aria-label={props.label}
        placement="bottom-start"
        sameWidth
        onSelect={(option) => option && props.onSelect(option.id)}
      />
    </div>
  )
}

export function HistoryRange(props: {
  prompts: SessionMessageUser[]
  from: string
  to: string
  select: (from: string, to: string) => void
}) {
  const language = useLanguage()
  const options = createMemo(() =>
    props.prompts.map((prompt, index) => {
      const text = messagePickerLabel(
        prompt,
        prompt.metadata?.displayText,
        language.t("ui.message.attachment.alt"),
      ).replace(/\s+/g, " ")
      const preview = text.length > 90 ? text.slice(0, 90) + "…" : text
      return { id: prompt.id, label: `${index + 1}. ${preview}` }
    }),
  )
  const position = (id: string) => options().findIndex((option) => option.id === id)
  return (
    <div class="grid w-full min-w-0 gap-2 sm:grid-cols-2">
      <PromptSelect
        label={language.t("review.range.from")}
        options={options()}
        current={props.from}
        onSelect={(from) => props.select(from, position(from) > position(props.to) ? from : props.to)}
      />
      <PromptSelect
        label={language.t("review.range.to")}
        options={options().slice(position(props.from))}
        current={props.to}
        onSelect={(to) => props.select(props.from, to)}
      />
    </div>
  )
}
