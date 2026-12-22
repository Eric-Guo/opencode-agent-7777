import type { SessionMessageInfo } from "@opencode/client/promise"
import { sameDirectory } from "@opencode/util/path"
import { createMemo, createResource, onCleanup, Show } from "solid-js"
import { prompt } from "@/composer/persistence-singleton"
import type { PromptCard } from "@/composer/schema"
import { Composer } from "@/composer/composer"
import { createPromptModelSelection } from "@/composer/selection"
import { bounded } from "@/runtime/server/operation"
import { currentLocalAgent, currentRuntime, state } from "@/runtime/server/session-store-compact"
import { sessionEvents } from "@/runtime/server/sync-session-compact"
import { createSessionRequestModel } from "@/session/requests/model"
import { createSessionFork } from "@/session/fork"
import { createSessionRevert } from "@/session/revert"
import { createSessionComposerController, type SessionComposerController } from "./controller"
import { SessionComposerRegion } from "./session-composer-region"
import { createTimelineActions } from "./timeline-actions"
import { rune } from "@/runtime/rune/state"
import { MeetingActions } from "./meeting-actions"
import { SessionQueuePanel } from "./queue-panel"
import { SessionTodoPill } from "./todo-pill"
import { sessionTodos, todoEnabled, todoPlan } from "./todos"

// Only sessions with an unfinished plan need the experimental flag. Keep the read stable across
// streaming updates and retain only the boolean, never the underlying configuration documents.
function createTodoPlan(messages: () => readonly SessionMessageInfo[]) {
  const snapshot = createMemo(() => (state.sessionStatus.type !== "idle" ? sessionTodos(messages()) : undefined))
  const plan = createMemo(() => todoPlan(snapshot()))
  const needed = createMemo(() => !!plan())
  const config = createMemo(() => {
    if (!needed()) return
    const runtime = currentRuntime()
    const directory = state.session?.location.directory
    if (!runtime || !directory) return
    const owner = new AbortController()
    const signal = AbortSignal.any([runtime.signal, owner.signal])
    const [allowed, { refetch }] = createResource(async () => {
      const entries = await bounded((signal) => runtime.api.config.get({ location: { directory } }, { signal }), {
        signal,
      })
      return todoEnabled(entries)
    })
    onCleanup(() => owner.abort())
    onCleanup(
      sessionEvents.listen((event) => {
        if (event.type !== "config.updated") return
        if (event.location && !sameDirectory(event.location.directory, directory)) return
        void refetch()
      }),
    )
    return allowed
  })
  // A missing endpoint or a pending read must never suspend the composer or show a previous flag.
  return () => {
    const allowed = config()
    return allowed?.state === "ready" && allowed() && plan()
  }
}

export function createActiveSessionRegion(visibleMessages: () => SessionMessageInfo[]) {
  const requests = createSessionRequestModel()
  const revert = createSessionRevert({ disabled: requests.blocked })
  const selection = createPromptModelSelection()
  const fork = createSessionFork({
    visibleMessages,
    preparingAttachments: () => active.composer.preparingAttachments(),
  })
  const active: SessionComposerController = createSessionComposerController({
    openFork: () => fork()?.openPicker,
    revert,
    visibleMessages,
    controls: () => ({
      agent: currentLocalAgent(),
      model: { selection, status: state.modelStatus },
    }),
    dock: { state: requests, ready: () => state.status === "ready" && !revert.busy() },
  })

  const cardTarget = createMemo((): ComposerCardTarget | undefined => {
    const runtime = currentRuntime()
    const scope = prompt.scope()
    if (!runtime || state.session?.parentID || state.recentSessionSwitchingID || active.composer.disabled()) return
    const current = () => cardTarget() === target && runtime.alive() && prompt.scope() === scope
    const target: ComposerCardTarget = {
      add(card) {
        if (!current()) return false
        prompt.addCard(card)
        return true
      },
      focus() {
        if (current()) active.composer.restoreFocus()
      },
    }
    return target
  })
  return {
    cardTarget,
    active,
    requests,
    actions: {
      revert,
      timeline: createTimelineActions({
        revert,
        fork,
        pending: active.queue.pending,
        chooseModel: () =>
          state.session && !state.session.parentID && !state.recentSessionSwitchingID
            ? active.composer.chooseModel()
            : undefined,
      }),
    },
  }
}

export type ComposerCardTarget = {
  add: (card: PromptCard) => boolean
  focus: VoidFunction
}

export type ActiveSessionRegionModel = ReturnType<typeof createActiveSessionRegion>

export function ActiveSessionComposerRegion(props: {
  model: SessionComposerController
  suggestionBoundary: () => HTMLElement | undefined
}) {
  const plan = createTodoPlan(props.model.visibleMessages)
  return (
    <SessionComposerRegion
      controller={props.model.region}
      composer={
        <>
          <Show when={!props.model.region.disabled() && plan()}>
            {(current) => {
              const runtime = currentRuntime()
              const returnFocus = () => {
                if (runtime?.alive() && runtime === currentRuntime() && !props.model.composer.disabled())
                  props.model.composer.restoreFocus()
              }
              return <SessionTodoPill plan={current()} onRetire={returnFocus} />
            }}
          </Show>
          <Show when={!rune()}>
            <MeetingActions model={props.model} />
          </Show>
          <SessionQueuePanel queue={props.model.queue} />
          <Composer model={props.model.composer} suggestionBoundary={props.suggestionBoundary} />
        </>
      }
    />
  )
}
