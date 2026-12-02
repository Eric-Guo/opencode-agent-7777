import { Icon } from "@opencode/ui/icon"
import { lazy } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { currentRuntime } from "@/runtime/server/session-store-compact"
import { HeaderActionButton } from "@/session/header/session-header-actions"
import { useSessionDialog } from "@/shell/commands/session-dialog-compact"

const ReviewPanel = lazy(() => import("./panel"))

// Upstream mounts review through the extension host; the compact app opens a dialog.
export function ReviewTrigger() {
  const language = useLanguage()
  const open = useSessionDialog({
    id: "compact-session-review",
    title: () => language.t("review.title"),
    loading: () => language.t("review.loading"),
    failed: () => language.t("review.loadFailed"),
    containerClass: "!h-[min(80vh,900px)] !w-[min(calc(100vw_-_16px),1100px)]",
    render: (runtime) => <ReviewPanel runtime={runtime} />,
  })

  return (
    <HeaderActionButton
      label={language.t("review.title")}
      icon={<Icon name="code" size="small" />}
      disabled={!currentRuntime()}
      onClick={() => open()}
    />
  )
}
