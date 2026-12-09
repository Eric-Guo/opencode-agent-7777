import { createMemo, lazy, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { currentRuntime, state } from "@/runtime/server/session-store-compact"
import type { SessionExporter } from "@/session/commands/export-session"
import { useSessionDialog } from "@/shell/commands/session-dialog-compact"
import { sessionContextUsage } from "./model"

const SessionContextTab = lazy(() => import("./tab"))

// Both the header and slash command open the same activation-scoped compact dialog.
export function useContextDialog(exporter: SessionExporter) {
  const language = useLanguage()
  const stats = createMemo(() =>
    sessionContextUsage({ session: state.session, messages: state.sessionMessages, models: state.models }),
  )
  const usd = createMemo(() => new Intl.NumberFormat(language.intl(), { style: "currency", currency: "USD" }))
  const cost = createMemo(() => usd().format(state.session?.cost ?? 0))
  const show = useSessionDialog({
    title: () => language.t("context.title"),
    loading: () => language.t("context.loading"),
    failed: () => language.t("context.failed"),
    containerClass: "!h-[min(80vh,640px)] !w-[min(calc(100vw_-_16px),900px)]",
  })
  const open = (returnFocus?: HTMLElement) =>
    show(
      (runtime) => (
        <Show when={currentRuntime() === runtime}>
          <SessionContextTab runtime={runtime} exporter={exporter} stats={stats()} cost={cost()} />
        </Show>
      ),
      returnFocus,
    )
  return { open, stats, cost }
}
