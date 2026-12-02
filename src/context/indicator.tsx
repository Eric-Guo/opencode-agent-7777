import { ContextUsage } from "@opencode/gui-plugins/context/context-usage"
import { Tooltip } from "@opencode/ui/tooltip"
import { createMemo, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useSessionCommands } from "@/session/commands/use-session-commands"

// The compact button owns dialog activation and focus restoration around the shared indicator.
export function SessionContextUsage() {
  const language = useLanguage()
  const { open, stats, cost } = useSessionCommands().context
  const labels = createMemo(() => ({
    cost: language.t("usage.cost"),
    usage: language.t("usage.usage"),
    tokens: language.t("usage.tokens"),
    view: language.t("usage.view"),
  }))
  const rows = [
    { label: "cost", value: cost },
    { label: "usage", value: () => `${stats().usage ?? 0}%` },
    { label: "tokens", value: () => (stats().total ?? 0).toLocaleString(language.intl()) },
  ] as const

  return (
    <Show when={stats().session}>
      <Tooltip
        value={
          <div class="flex w-[120px] flex-col gap-2">
            <For each={rows}>
              {(row) => (
                <div class="flex min-w-0 items-center gap-4">
                  <span class="shrink-0 text-v2-text-text-muted">{labels()[row.label]}</span>
                  <span class="ml-auto min-w-0 truncate text-right text-v2-text-text-base">{row.value()}</span>
                </div>
              )}
            </For>
          </div>
        }
        placement="bottom"
      >
        <button
          type="button"
          class="flex h-[30px] w-[30px] items-center justify-center rounded-full hover:bg-v2-overlay-simple-overlay-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          aria-label={labels().view}
          aria-haspopup="dialog"
          onClick={(event) => {
            // Capture the ring as the return target for pointer and keyboard activation.
            event.currentTarget.focus({ preventScroll: true })
            open(event.currentTarget)
          }}
        >
          <ContextUsage
            variant="indicator"
            tokens={stats().message?.tokens}
            contextLimit={stats().model?.limit.context}
            labels={labels()}
          />
        </button>
      </Tooltip>
    </Show>
  )
}
