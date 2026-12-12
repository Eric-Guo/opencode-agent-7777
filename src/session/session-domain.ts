import type { SessionMessageInfo, SessionMessageUser } from "@opencode/client/promise"

// A shell invocation occupies one dialog in both hydration and the compact timeline.
export function isSessionDialogRoot(message: SessionMessageInfo) {
  return message.type === "user" || message.type === "shell"
}

export function normalizeSessionTab(tab: string, normalizeFileTab: (tab: string) => string) {
  if (!tab.startsWith("file://")) return tab
  return normalizeFileTab(tab)
}

export function normalizeSessionTabs(tabs: string[], normalize: (tab: string) => string) {
  return [...new Set(tabs.map(normalize))]
}

export function selectSessionUserMessages(
  messages: readonly SessionMessageInfo[],
  include?: (messageID: string) => boolean,
) {
  return messages.filter((message): message is SessionMessageUser => {
    return message.type === "user" && (include?.(message.id) ?? true)
  })
}

// The caller supplies the projected window. A local echo or waiting steer can look like a prompt there.
export function selectDeliveredPrompts(
  messages: readonly SessionMessageInfo[],
  runtime: { deliveredPrompt: (id: string) => SessionMessageUser | undefined },
) {
  return selectSessionUserMessages(messages, (id) => !!runtime.deliveredPrompt(id))
}
