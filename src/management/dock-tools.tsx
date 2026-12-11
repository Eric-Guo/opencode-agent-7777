import { createSignal, Show, type JSX } from "solid-js"
import { SessionContextTab } from "@/context/tab"
import { Activity, Task } from "@/nexus/activity"
import { useLanguage } from "@/runtime/i18n/language"
import { createManagementClient, type ManagementClient } from "./client"
import type { ChatController } from "@/nexus/controller"
import type { BuiltinDockTool } from "./conversation-dock"
import type { ConversationDock, DockParams } from "./dock"
import { Schedules } from "./schedules"
import { TerminalSession, Terminals } from "./terminals"

type Open = (workspace: string, conversation: string) => void

function DockManagement(props: { chat: ChatController; children(client: ManagementClient): JSX.Element }) {
  const client = createManagementClient(props.chat)
  return (
    <div class="nexus-settings-content">
      <Show when={client.state.error}>
        <p role="alert">{client.state.error}</p>
      </Show>
      <Show when={client.state.notice}>
        <p role="status">{client.state.notice}</p>
      </Show>
      {props.children(client)}
    </div>
  )
}

function ConversationSchedules(props: { client: ManagementClient; open: Open; conversation: string }) {
  const [selected, select] = createSignal("")
  return (
    <Schedules
      client={props.client}
      open={props.open}
      selected={selected()}
      select={select}
      conversation={props.conversation}
    />
  )
}

export function createDockTools(client: ManagementClient, dock: ConversationDock, open: Open): BuiltinDockTool[] {
  const language = useLanguage()
  const chat = client.chat
  const hasConversation = () => !!chat.s.id
  const target = (params: DockParams) =>
    typeof params.run === "string" && typeof params.task === "string"
      ? { run: params.run, task: params.task }
      : undefined

  return [
    {
      key: "nexus.activity",
      get title() {
        return language.t("chat.activity")
      },
      listed: hasConversation,
      render: () => (
        <div class="chat-inspect">
          <Activity chat={chat} />
        </div>
      ),
    },
    {
      key: "nexus.usage",
      get title() {
        return language.t("dock.usage")
      },
      listed: hasConversation,
      render: () => <SessionContextTab chat={chat} usageOnly />,
    },
    {
      key: "nexus.schedules",
      get title() {
        return language.t("dock.schedules")
      },
      listed: hasConversation,
      render: () => (
        <Show when={chat.s.id} keyed fallback={<p>{language.t("dock.noConversation")}</p>}>
          {(id) => (
            <DockManagement chat={chat}>
              {(scoped) => <ConversationSchedules client={scoped} open={open} conversation={id} />}
            </DockManagement>
          )}
        </Show>
      ),
    },
    {
      key: "nexus.terminals",
      get title() {
        return language.t("dock.terminals")
      },
      listed: () => true,
      render: () => (
        <DockManagement chat={chat}>
          {(scoped) => (
            <Terminals
              client={scoped}
              onAttach={(address) =>
                dock.open("nexus.terminal", {
                  id: JSON.stringify(["nexus.terminal", address.run, address.task]),
                  params: address,
                })
              }
            />
          )}
        </DockManagement>
      ),
    },
    {
      key: "nexus.task",
      title: (params) => String(params.name ?? params.task ?? language.t("dock.task")),
      render: (params) => (
        <Show when={target(params)} keyed>
          {(address) => (
            <div class="chat-inspect">
              <Task chat={chat} {...address} name={String(params.name ?? address.task)} defaultOpen inDock />
            </div>
          )}
        </Show>
      ),
    },
    {
      key: "nexus.terminal",
      title: (params) => language.t("dock.terminal", { run: String(params.run ?? "") }),
      render: (params) => (
        <Show when={target(params)} keyed>
          {(address) => <TerminalSession client={client} target={address} />}
        </Show>
      ),
    },
  ]
}
