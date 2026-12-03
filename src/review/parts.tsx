import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { TextInput } from "@opencode/ui/text-input"
import type { SessionMessageUser } from "@opencode/client/promise"
import { Show, createEffect } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { HistoryRange } from "./history-range"
import type { ChangeMode, ReviewModel } from "./model"

// The extension owns the same title/control boundary; the compact dialog supplies its local model.
export function ReviewTitle(props: { review: ReviewModel; prompts: SessionMessageUser[] }) {
  const language = useLanguage()
  const [form, setForm] = createStore({ base: "" })
  const modes: ChangeMode[] = ["turn", "range", "working", "branch", "committed"]
  const hasBase = () => ["branch", "committed"].includes(props.review.state.source.mode)
  const range = () => {
    const source = props.review.state.source
    return source.mode === "range" ? source : undefined
  }
  const selectMode = (mode: ChangeMode | null) => {
    if (!mode) return
    if (mode !== "range") return void props.review.select({ mode, base: form.base })
    const first = props.prompts[0]
    const last = props.prompts.at(-1)
    if (first && last) void props.review.select({ mode, from: first.id, to: last.id })
  }
  // A revert or a moving nine-dialog window can retire either endpoint while the dialog is open.
  createEffect(() => {
    const source = range()
    if (source && (!props.prompts.some((p) => p.id === source.from) || !props.prompts.some((p) => p.id === source.to)))
      void props.review.select({ mode: "turn" })
  })

  return (
    <div class="flex min-w-0 flex-wrap items-center gap-2">
      <Select
        options={props.prompts.length ? modes : modes.filter((mode) => mode !== "range")}
        current={props.review.state.source.mode}
        label={(mode) => language.t(`review.mode.${mode}`)}
        aria-label={language.t("review.mode.label")}
        placement="bottom-start"
        onSelect={selectMode}
      />
      <Show when={range()}>
        {(source) => (
          <HistoryRange
            prompts={props.prompts}
            from={source().from}
            to={source().to}
            select={(from, to) => void props.review.select({ mode: "range", from, to })}
          />
        )}
      </Show>
      <Show when={hasBase()}>
        <form
          class="flex min-w-0 flex-1 basis-64 items-center gap-2 sm:max-w-sm"
          onSubmit={(event) => {
            event.preventDefault()
            selectMode(props.review.state.source.mode)
          }}
        >
          <TextInput
            class="min-w-0 !w-0 !flex-1"
            aria-label={language.t("review.base.label")}
            placeholder={language.t("review.base.default")}
            value={form.base}
            onInput={(event) => setForm("base", event.currentTarget.value)}
          />
          <Button type="submit" variant="neutral" size="small">
            {language.t("review.base.apply")}
          </Button>
        </form>
      </Show>
    </div>
  )
}

export function ReviewDescription(props: { review: ReviewModel }) {
  const language = useLanguage()
  const keys = {
    turn: "review.description",
    range: "review.description.range",
    working: "review.description.working",
    branch: "review.description.branch",
    committed: "review.description.committed",
  } as const satisfies Record<ChangeMode, string>

  const description = () => {
    const source = props.review.state.source
    if (source.mode === "branch" || source.mode === "committed")
      return language.t(keys[source.mode], { base: source.base ?? language.t("review.base.default") })
    return language.t(keys[source.mode])
  }
  return <p class="break-words text-12-regular text-text-weak">{description()}</p>
}

export function ReviewEmpty(props: { review: ReviewModel }) {
  const language = useLanguage()

  return (
    <div class="p-6 text-center text-13-regular text-text-weak" role="status">
      {props.review.state.source.mode === "turn"
        ? language.t("review.empty")
        : language.t(`review.empty.${props.review.state.source.mode}`)}
    </div>
  )
}
