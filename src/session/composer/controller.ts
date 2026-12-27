import type { Accessor } from "solid-js"
import type { SessionMessageInfo } from "@opencode/client/promise"
import type { ComposerControls } from "@/composer/adapter"
import { createComposerModel } from "@/composer/model"
import { createSessionCompactor } from "@/session/commands/compact"
import { useSessionCommands } from "@/session/commands/use-session-commands"
import type { SessionRevert } from "@/session/revert"
import { useSettings } from "@/settings/model"
import { createActiveComposerAdapter } from "./adapter"
import { createSessionComposerRegionController } from "./session-composer-region-controller"
import { createSessionQueue } from "./queue"

export function createSessionComposerController(input: {
  controls: Accessor<ComposerControls>
  openFork: Accessor<(() => void) | undefined>
  revert: SessionRevert
  dock: Parameters<typeof createSessionComposerRegionController>[0]
  visibleMessages: Accessor<readonly SessionMessageInfo[]>
}) {
  const settings = useSettings()
  const { commands } = useSessionCommands()
  const region = createSessionComposerRegionController(input.dock)
  const adapter = createActiveComposerAdapter({
    controls: input.controls,
    disabled: region.disabled,
  })
  const queue = createSessionQueue({
    draft: adapter.state,
    restoreFocus: (cursor) => composer.restoreFocus(cursor),
    working: adapter.working,
    disabled: () => region.disabled() || adapter.submitting(),
    behavior: settings.general.followUpBehavior,
  })
  const commandsDisabled = () => !!queue.editing() || queue.busy()
  const compact = createSessionCompactor({ visibleMessages: input.visibleMessages, disabled: commandsDisabled })
  const composer = createComposerModel(
    {
      ...adapter,
      disabled: () => adapter.disabled() || queue.undoing() || queue.saving(),
      commands: () =>
        commands({
          compact,
          openFork: input.openFork(),
          revert: input.revert,
          disabled: commandsDisabled,
          preparingAttachments: () => composer.preparingAttachments(),
          restoreFocusIfLost: () => composer.restoreFocusIfLost(),
        }),
    },
    { queue },
  )

  return {
    region,
    visibleMessages: input.visibleMessages,
    composer,
    queue,
    drop: {
      active: () => !region.disabled() && composer.state.drag === "active",
    },
  }
}

export type SessionComposerController = ReturnType<typeof createSessionComposerController>
