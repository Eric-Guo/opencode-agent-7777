import type { SessionMessageUser } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { createMemo, createSignal, For, Show } from "solid-js"
import type { ComposerCardTarget } from "@/composer/types"
import type { ChatController } from "@/nexus/controller"
import { AnswerReview } from "@/nexus/output-files"
import { useLanguage } from "@/runtime/i18n/language"
import { useSessionDialog } from "@/shell/commands/session-dialog-compact"
import { HistoryRange } from "./history-range"

type Props = { chat: ChatController; prompts: SessionMessageUser[]; cardTarget?: ComposerCardTarget }

export function HistoryReviewButton(props: Props) {
  const language = useLanguage()
  const open = useSessionDialog(props.chat)
  return (
    <Button
      variant="ghost-muted"
      aria-haspopup="dialog"
      onClick={(event: MouseEvent & { currentTarget: HTMLButtonElement }) =>
        open({
          trigger: event.currentTarget,
          title: () => language.t("review.mode.range"),
          bodyClass: "min-h-0 overflow-auto",
          render: (closeWithFocus) => <HistoryReview {...props} closeWithFocus={closeWithFocus} />,
        })
      }
    >
      {language.t("review.mode.range")}
    </Button>
  )
}

function HistoryReview(props: Props & { closeWithFocus: (focus: VoidFunction) => void }) {
  const language = useLanguage()
  const [selection, setSelection] = createSignal<{ from: string; to: string }>()
  const range = createMemo(() => {
    const selected = selection()
    if (selected && [selected.from, selected.to].every((id) => props.prompts.some((prompt) => prompt.id === id)))
      return selected
    return { from: props.prompts[0]?.id ?? "", to: props.prompts.at(-1)?.id ?? "" }
  })
  const changes = createMemo(() => {
    const turns = props.chat.s.snapshot.turns
    const from = turns.findIndex((turn) => turn.id + "-prompt" === range().from)
    const to = turns.findIndex((turn) => turn.id + "-prompt" === range().to)
    if (from < 0 || to < from) return []
    const next = turns.findIndex((turn, index) => index > to && turn.prompt !== null)
    return turns.slice(from, next < 0 ? undefined : next).filter((turn) => turn.review && turn.variant && !turn.pruned)
  })
  const target = (): ComposerCardTarget | undefined => {
    const composer = props.cardTarget
    if (!composer) return
    return {
      add: composer.add,
      focus: () => props.closeWithFocus(composer.focus),
    }
  }
  return (
    <>
      <HistoryRange prompts={props.prompts} {...range()} select={(from, to) => setSelection({ from, to })} />
      <For each={changes()} fallback={<p>{language.t("review.empty.range")}</p>}>
        {(turn) => (
          <Show when={turn.variant} keyed>
            {(variant) => (
              <section class="mt-4">
                <h3 class="truncate">{turn.prompt || turn.id}</h3>
                <AnswerReview
                  chat={props.chat}
                  query={{ turn: turn.id, variant }}
                  cardTarget={target()}
                  valid={() => changes().some((current) => current.id === turn.id && current.variant === variant)}
                  inline
                  history
                />
              </section>
            )}
          </Show>
        )}
      </For>
    </>
  )
}
