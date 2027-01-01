import { For, Show, createMemo } from "solid-js"
import { Button } from "@opencode/ui/button"
import { DockPrompt } from "@opencode/session-ui/dock-prompt"
import { Icon } from "@opencode/ui/icon"
import { useI18n } from "@opencode/ui/context/i18n"

import type { Decision, Resolution } from "@/nexus/chat"
import { McpTargetDetails } from "@/nexus/mcp-target"
import { useLanguage } from "@/runtime/i18n/language"

export function SessionPermissionDock(props: {
  decision: Pick<Decision, "tool" | "tool_input" | "target" | "effect_profile" | "mcp" | "siteGrant">
  responding: boolean
  reply: (response: Resolution) => void
}) {
  const i18n = useI18n()
  const language = useLanguage()
  const d = () => props.decision
  const resources = createMemo(() => {
    const input = d().tool_input ?? {}
    if (d().mcp || d().tool !== "bash" || typeof input.command !== "string") return [JSON.stringify(input, null, 2)]
    const { command, workdir, ...rest } = input
    const lines = [command]
    if (typeof workdir === "string") lines.push(language.t("nexus.workdir", { directory: workdir }))
    if (Object.keys(rest).length) lines.push(JSON.stringify(rest, null, 2))
    return lines
  })

  return (
    <DockPrompt
      kind="permission"
      header={
        <div data-slot="permission-row" data-variant="header">
          <span data-slot="permission-icon">
            <Icon name="warning" size="normal" />
          </span>
          <div data-slot="permission-header-title">{d().tool || language.t("notification.permission.title")}</div>
        </div>
      }
      footer={
        <>
          <div />
          <div data-slot="permission-footer-actions">
            <Button
              variant="ghost"
              size="normal"
              onClick={() => props.reply({ action: "deny" })}
              disabled={props.responding}
            >
              {i18n.t("ui.permission.deny")}
            </Button>
            <Show when={d().siteGrant}>
              <Button
                variant="neutral"
                size="normal"
                onClick={() => props.reply({ action: "site" })}
                disabled={props.responding}
              >
                {language.t("chat.site", { site: d().siteGrant ?? "" })}
              </Button>
            </Show>
            <Button
              variant="contrast"
              size="normal"
              onClick={() => props.reply({ action: "approve" })}
              disabled={props.responding}
            >
              {i18n.t("ui.permission.allowOnce")}
            </Button>
          </div>
        </>
      }
    >
      <Show when={d().mcp || d().target || d().effect_profile}>
        <div data-slot="permission-row">
          <span data-slot="permission-spacer" aria-hidden="true" />
          <div data-slot="permission-hint">
            <Show when={d().mcp}>{(target) => <McpTargetDetails target={target()} />}</Show>
            <Show when={d().target || d().effect_profile}>
              <dl class="grid gap-2">
                <For
                  each={[
                    { label: language.t("nexus.executionTarget"), value: d().target },
                    { label: language.t("nexus.effectProfile"), value: d().effect_profile },
                  ]}
                >
                  {(entry) => (
                    <Show when={entry.value}>
                      {(value) => (
                        <div>
                          <dt>{entry.label}</dt>
                          <dd>
                            <pre class="max-h-48 overflow-auto whitespace-pre-wrap break-all">
                              {JSON.stringify(value(), null, 2)}
                            </pre>
                          </dd>
                        </div>
                      )}
                    </Show>
                  )}
                </For>
              </dl>
            </Show>
          </div>
        </div>
      </Show>

      <Show when={resources().length > 0}>
        <div data-slot="permission-row">
          <span data-slot="permission-spacer" aria-hidden="true" />
          <div data-slot="permission-patterns">
            <For each={resources()}>
              {(pattern) => <code class="text-12-regular text-text-base whitespace-pre-wrap break-all">{pattern}</code>}
            </For>
          </div>
        </div>
      </Show>
    </DockPrompt>
  )
}
