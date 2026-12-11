import type { SessionInfo } from "@opencode/client/promise"
import { Menu } from "@opencode/ui/menu"
import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { copyableSessionTitle, useCopySessionValue } from "./copy"

export function SessionCopyMenu(props: { session: SessionInfo; mount?: HTMLElement; onSelect: () => boolean }) {
  const language = useLanguage()
  const copy = useCopySessionValue()
  const select = (text: string) => {
    // The recent-session picker can unmount this row as soon as the selection is accepted.
    if (props.onSelect()) void copy(text)
  }

  return (
    <Menu.Sub gutter={4} overflowPadding={16} overlap>
      <Menu.SubTrigger>{language.t("session.copy")}</Menu.SubTrigger>
      <Menu.Portal mount={props.mount}>
        <Menu.SubContent data-owns-escape>
          <Menu.Item onSelect={() => select(props.session.id)}>{language.t("session.copy.id")}</Menu.Item>
          <Show when={copyableSessionTitle(props.session.title)}>
            {(title) => <Menu.Item onSelect={() => select(title())}>{language.t("session.copy.title")}</Menu.Item>}
          </Show>
          <Menu.Item onSelect={() => select(props.session.projectID)}>{language.t("session.copy.projectID")}</Menu.Item>
        </Menu.SubContent>
      </Menu.Portal>
    </Menu.Sub>
  )
}
