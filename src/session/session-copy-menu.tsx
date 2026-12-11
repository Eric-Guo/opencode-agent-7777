import { Menu } from "@opencode/ui/menu"
import { Show } from "solid-js"
import { workspaceFromScope, type ConversationTarget } from "@/nexus/chat"
import { useLanguage } from "@/runtime/i18n/language"
import { copyableSessionTitle, useCopySessionValue } from "./copy"

export function SessionCopyMenu(props: {
  target: ConversationTarget
  title?: string
  mount?: HTMLElement
  onSelect: () => void
}) {
  const language = useLanguage()
  const write = useCopySessionValue()
  const copy = (text: string) => {
    // The recent-session picker can unmount this row as soon as the selection is accepted.
    props.onSelect()
    return write(text)
  }

  return (
    <Menu.Sub gutter={4} overflowPadding={16} overlap>
      <Menu.SubTrigger>{language.t("session.copy")}</Menu.SubTrigger>
      <Menu.Portal mount={props.mount}>
        <Menu.SubContent data-owns-escape>
          <Menu.Item onSelect={() => void copy(props.target.id)}>{language.t("session.copy.id")}</Menu.Item>
          <Show when={copyableSessionTitle(props.title)}>
            {(title) => <Menu.Item onSelect={() => void copy(title())}>{language.t("session.copy.title")}</Menu.Item>}
          </Show>
          <Show when={workspaceFromScope(props.target.scope)}>
            {(id) => <Menu.Item onSelect={() => void copy(id())}>{language.t("session.copy.workspaceID")}</Menu.Item>}
          </Show>
        </Menu.SubContent>
      </Menu.Portal>
    </Menu.Sub>
  )
}
