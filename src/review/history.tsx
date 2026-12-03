import type { SessionMessageUser } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { uuid } from "@opencode/util/uuid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { ComposerCardTarget } from "@/composer/types"
import type { ChatController } from "@/nexus/controller"
import { AnswerReview } from "@/nexus/output-files"
import { useLanguage } from "@/runtime/i18n/language"
import { HistoryRange } from "./history-range"

type Props = { chat: ChatController; prompts: SessionMessageUser[]; cardTarget?: ComposerCardTarget }

export function HistoryReviewButton(props: Props) {
  const language = useLanguage()
  const dialog = useDialog()
  function open() {
    const owner = props.chat.selectionSignal()
    const id = uuid()
    const close = () => dialog.close(id)
    owner.addEventListener("abort", close, { once: true })
    void dialog.show(
      () => {
        createEffect(() => {
          if (!props.prompts.length || props.chat.s.accessDenied) close()
        })
        return <HistoryReview {...props} close={close} />
      },
      () => owner.removeEventListener("abort", close),
      id,
      owner,
    )
  }
  return (
    <Button variant="ghost-muted" aria-haspopup="dialog" onClick={open}>
      {language.t("review.mode.range")}
    </Button>
  )
}

function HistoryReview(props: Props & { close: VoidFunction }) {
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
      focus: () => {
        props.close()
        requestAnimationFrame(composer.focus)
      },
    }
  }
  return (
    <Dialog size="x-large" fit>
      <DialogHeader>
        <DialogTitleGroup title={language.t("review.mode.range")} description={props.chat.s.snapshot.detail?.title} />
      </DialogHeader>
      <DialogBody class="min-h-0 overflow-auto">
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
      </DialogBody>
    </Dialog>
  )
}
