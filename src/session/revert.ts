import { createEffect, createMemo, createSignal, on } from "solid-js"
import type { ChatController } from "@/nexus/controller"
import type { createSessionFork } from "./fork"

// Nexus can permanently delete the last turn, but it cannot un-delete it. Rewind through
// the previous completed variant and keep the source conversation as the Redo destination.
export function createSessionRevert(
  chat: ChatController,
  fork: ReturnType<typeof createSessionFork>,
  select: (id: string) => void,
) {
  const s = chat.s
  type ReturnPoint = { id: string; position?: number }
  const [redo, setRedo] = createSignal<ReturnPoint[]>([])
  function remember(stack: ReturnPoint[]) {
    setRedo(stack)
    if (stack.length) chat.selectionSignal().addEventListener("abort", () => setRedo([]), { once: true })
  }
  const idle = () =>
    chat.writable() &&
    !s.sending &&
    !s.prepared &&
    !s.loadingHistory &&
    !s.snapshot.busy &&
    !s.snapshot.detail?.active &&
    !s.snapshot.pending.length &&
    !s.snapshot.decisions.length

  // A new delivery on the branch retires the return path, including work from another client.
  createEffect(
    on(
      () => s.acceptedInput,
      () => setRedo([]),
      { defer: true },
    ),
  )
  createEffect(() => {
    const point = redo().at(-1)
    if (!point) return
    if (
      s.snapshot.busy ||
      s.snapshot.pending.length ||
      s.accessDenied ||
      (s.hydrated && s.snapshot.turns.at(-1)?.position !== point.position)
    )
      setRedo([])
  })
  const target = createMemo(() => {
    const turns = s.snapshot.turns
    const last = turns.at(-1)
    if (!s.id || !last?.prompt || last.kind || last.status !== "completed") return
    const previous = turns.at(-2)
    if (previous) {
      if (!previous.variant || previous.kind || previous.prompt === null || previous.status !== "completed") return
    } else if (s.hasOlder) return
    // Keep primitive identities. Solid reconciles the turn objects in place on refresh.
    return {
      turn: last.id,
      variant: last.variant,
      prompt: last.prompt,
      previous: previous?.id,
      baseVariant: previous?.variant,
      position: previous?.position,
    }
  })
  const parked = () => !!target() && !target()?.previous && chat.hasParkedDraft("")
  return {
    target,
    parked,
    canUndo: () => idle() && !!target() && fork.available() && !parked(),
    canRedo: () => idle() && redo().length > 0,
    async undo(inline: boolean, current: () => boolean) {
      const point = target()
      if (!point) return
      const open = (id: string) => {
        if (!current() || !idle() || chat.hasParkedDraft(id)) return
        const stack = [...redo(), { id: s.id, position: point.position }]
        if (inline) chat.edit("")
        select(id)
        chat.restorePrompt(point.prompt)
        remember(stack)
      }
      if (point.previous) await fork.fork(point.previous + "-prompt", open)
      else open("")
    },
    redo() {
      const stack = redo()
      const id = stack.at(-1)?.id
      if (!id || !idle()) return
      chat.restorePrompt("")
      select(id)
      remember(stack.slice(0, -1))
    },
  }
}
