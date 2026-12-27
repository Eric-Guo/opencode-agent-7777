import type { SessionMessageUser } from "@opencode/client/promise"
import { showToast } from "@opencode/ui/toast"
import { uuid } from "@opencode/util/uuid"
import { createMemo, createSignal, type Accessor } from "solid-js"
import type { ConversationTarget } from "@/nexus/chat"
import { request, RequestError, type ChatController } from "@/nexus/controller"
import { useLanguage } from "@/runtime/i18n/language"
import { bounded } from "@/runtime/server/operation"
import { readableError } from "@/shell/errors/readable"
import { useForkDialog } from "./commands/fork-dialog"

type ForkAttempt = {
  target: ConversationTarget
  turn: string
  variant: string
  key: string
}

export function createSessionFork(
  chat: ChatController,
  owner: Accessor<ConversationTarget | undefined>,
  messages: Accessor<readonly SessionMessageUser[]>,
) {
  const language = useLanguage()
  const candidates = createMemo(() => {
    const turns = new Map(
      chat.s.snapshot.turns
        .filter((turn) => turn.status === "completed" && !turn.kind && turn.variant)
        .map((turn) => [turn.id + "-prompt", turn]),
    )
    return messages().flatMap((message) => {
      const turn = turns.get(message.id)
      return turn?.variant ? [{ message, turn: turn.id, variant: turn.variant }] : []
    })
  })
  const [operation, setOperation] = createSignal<
    { status: "idle" } | { status: "creating" | "uncertain"; attempt: ForkAttempt }
  >({ status: "idle" })
  const available = () => {
    const current = operation()
    return (
      !!owner() &&
      chat.writable() &&
      !chat.s.sending &&
      candidates().length > 0 &&
      !(current.status === "creating" && current.attempt.target === owner())
    )
  }

  async function fork(messageID: string, select: (id: string) => void) {
    const target = owner()
    const row = candidates().find(({ message }) => message.id === messageID)
    if (!target || !row || !available()) return
    const { turn, variant } = row
    const current = operation()
    const previous = current.status === "uncertain" ? current.attempt : undefined
    const key =
      previous?.target === target && previous.turn === turn && previous.variant === variant ? previous.key : uuid()
    const attempt = { target, turn, variant, key }
    setOperation({ status: "creating", attempt })
    const selection = chat.selectionSignal()
    try {
      const result = await bounded(
        (signal) =>
          request<{ id: string }>(
            `/chats/${encodeURIComponent(target.id)}/fork`,
            target.scope,
            {
              turn,
              variant,
              key,
            },
            signal,
          ),
        { signal: selection, timeoutMs: 30_000 },
      )
      if (owner() === target && !selection.aborted && !chat.s.sending) select(result.id)
    } catch (error) {
      const uncertain = !(error instanceof RequestError) || error.status >= 500
      const active = operation()
      if (uncertain && owner() === target && active.status === "creating" && active.attempt === attempt)
        setOperation({ status: "uncertain", attempt })
      if (owner() === target && !selection.aborted)
        showToast({ variant: "error", title: language.t("command.session.fork"), description: readableError(error) })
    } finally {
      const active = operation()
      if (active.status === "creating" && active.attempt === attempt) setOperation({ status: "idle" })
    }
  }

  const pick = useForkDialog(
    owner,
    () => candidates().map(({ message }) => message),
    (id) => void fork(id, chat.select),
  )
  return {
    available,
    fork,
    open() {
      if (available()) pick()
    },
  }
}
