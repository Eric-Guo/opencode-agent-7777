import type { SessionInfo } from "@opencode/client/promise"
import { writeClipboard } from "@opencode/session-ui/copy"
import { Menu } from "@opencode/ui/menu"
import { showToast } from "@opencode/ui/toast"
import { isFallbackTitle } from "@opencode/util/session-title-fallback"
import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"

export function SessionCopyMenu(props: { session: SessionInfo; mount?: HTMLElement; onSelect: () => boolean }) {
  const language = useLanguage()
  const copyableTitle = () => {
    const title = props.session.title
    return title?.trim() && !isFallbackTitle(title) ? title : undefined
  }
  const copy = async (text: string) => {
    // The recent-session picker can unmount this row as soon as the selection is accepted.
    if (!props.onSelect()) return
    const title = language.t("session.copy.failed")
    try {
      if (await writeClipboard(text)) return
      showToast({ variant: "error", title })
    } catch (error) {
      showToast({ variant: "error", title, description: error instanceof Error ? error.message : undefined })
    }
  }

  return (
    <Menu.Sub gutter={4} overflowPadding={16} overlap>
      <Menu.SubTrigger>{language.t("session.copy")}</Menu.SubTrigger>
      <Menu.Portal mount={props.mount}>
        <Menu.SubContent data-owns-escape>
          <Menu.Item onSelect={() => void copy(props.session.id)}>{language.t("session.copy.id")}</Menu.Item>
          <Show when={copyableTitle()}>
            {(title) => <Menu.Item onSelect={() => void copy(title())}>{language.t("session.copy.title")}</Menu.Item>}
          </Show>
          <Menu.Item onSelect={() => void copy(props.session.projectID)}>
            {language.t("session.copy.projectID")}
          </Menu.Item>
        </Menu.SubContent>
      </Menu.Portal>
    </Menu.Sub>
  )
}
