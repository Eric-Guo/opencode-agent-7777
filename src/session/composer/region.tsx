import { createMemo } from "solid-js"
import { prompt } from "@/composer/persistence-singleton"
import type { PromptCard } from "@/composer/schema"
import type { SessionMessageInfo } from "@opencode/client/promise"
import { Composer } from "@/composer/composer"
import { createPromptModelSelection } from "@/composer/selection"
import { currentLocalAgent, currentRuntime, state } from "@/runtime/server/session-store-compact"
import { createSessionRequestModel } from "@/session/requests/model"
import { createSessionFork } from "@/session/fork"
import { createSessionRevert } from "@/session/revert"
import { createSessionComposerController, type SessionComposerController } from "./controller"
import { SessionComposerRegion } from "./session-composer-region"
import { createTimelineActions } from "./timeline-actions"
import { SessionQueuePanel } from "./queue-panel"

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
  return (
    <SessionComposerRegion
      controller={props.model.region}
      composer={
        <>
          <SessionQueuePanel queue={props.model.queue} />
          <Composer model={props.model.composer} suggestionBoundary={props.suggestionBoundary} />
        </>
      }
    />
  )
}
