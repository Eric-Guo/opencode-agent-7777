import { showToast } from "@opencode/ui/toast"
import { createEffect, createMemo, createSignal, onCleanup, type Accessor } from "solid-js"
import type { ConversationTarget } from "@/nexus/chat"
import { request, RequestError, type ChatController } from "@/nexus/controller"
import { useLanguage } from "@/runtime/i18n/language"
import { bounded } from "@/runtime/server/operation"
import { readableError } from "@/shell/errors/readable"

type Receipt = { id: string; position: number }
type Compaction = { status: "idle" | "requesting" } | { status: "accepted"; turn: Receipt }

export function createSessionCompactor(
  chat: ChatController,
  owner: Accessor<ConversationTarget | undefined>,
  eligible: Accessor<boolean>,
) {
  const language = useLanguage()
  const missing = () => language.t("session.compact.unavailable")
  const activation = createMemo(() => {
    const target = owner()
    if (!target?.id) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    const [state, setState] = createSignal<Compaction>({ status: "idle" })
    const turns = () => chat.s.snapshot.turns
    const running = createMemo(() =>
      turns().some((turn) => turn.kind === "summary" && ["running", "pending"].includes(turn.status)),
    )
    // Between turns Nexus creates a summary. Mid-reply the receipt identifies the existing host turn.
    const hostStatus = createMemo(() => {
      const operation = state()
      if (operation.status !== "accepted") return
      const host = turns().find((turn) => turn.id === operation.turn.id)
      if (host) return ["pending", "running"].includes(host.status) ? "running" : "settled"
      return turns().some((turn) => turn.position >= operation.turn.position) ? "settled" : "missing"
    })
    createEffect(() => {
      if (hostStatus() === "settled") return setState({ status: "idle" })
      if (hostStatus() !== "missing") return
      // A missed or deleted turn must not lock the command forever.
      const timer = setTimeout(() => setState({ status: "idle" }), 60_000)
      onCleanup(() => clearTimeout(timer))
    })
    const unavailable = () => {
      if (!chat.writable() || !eligible() || chat.s.sending || chat.s.snapshot.decisions.length) return missing()
      if (state().status !== "idle" || running()) return language.t("session.compact.pending")
    }
    const run = async () => {
      if (unavailable() || controller.signal.aborted) return
      const previous = turns().at(-1)?.position ?? -1
      setState({ status: "requesting" })
      try {
        const turn = await request<Receipt>(
          "/chats/" + encodeURIComponent(target.id) + "/compact",
          target.scope,
          {},
          AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
        )
        if (controller.signal.aborted) return
        setState({ status: "accepted", turn })
        void chat.refresh()
      } catch (error) {
        if (controller.signal.aborted) return
        // There is no idempotency key for compaction. Re-read after an uncertain response, never resend.
        const refused = error instanceof RequestError && error.status < 500
        if (!refused) await bounded(() => chat.refresh(), { signal: controller.signal }).catch(() => {})
        if (controller.signal.aborted) return
        setState({ status: "idle" })
        if (!refused && turns().some((turn) => turn.kind === "summary" && turn.position > previous)) return
        showToast({
          variant: "error",
          title: language.t("session.compact.failed"),
          description: readableError(error),
        })
      }
    }
    return { unavailable, run }
  })
  return {
    unavailable: () => {
      const active = activation()
      return active ? active.unavailable() : missing()
    },
    run: () => void activation()?.run(),
  }
}
