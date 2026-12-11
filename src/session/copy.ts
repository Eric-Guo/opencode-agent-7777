import { writeClipboard } from "@opencode/session-ui/copy"
import { showToast } from "@opencode/ui/toast"
import { isFallbackTitle } from "@opencode/util/session-title-fallback"
import { useLanguage } from "@/runtime/i18n/language"

export function copyableSessionTitle(title?: string) {
  return title?.trim() && !isFallbackTitle(title) ? title : undefined
}

export function useCopySessionValue() {
  const language = useLanguage()
  return async (text: string) => {
    const title = language.t("session.copy.failed")
    try {
      if (await writeClipboard(text)) return
      showToast({ variant: "error", title })
    } catch (error) {
      showToast({ variant: "error", title, description: error instanceof Error ? error.message : undefined })
    }
  }
}
