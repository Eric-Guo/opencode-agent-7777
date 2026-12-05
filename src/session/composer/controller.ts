import type { Accessor } from "solid-js"
import type { ComposerControls } from "@/composer/adapter"
import { createComposerModel } from "@/composer/model"
import { useSettings } from "@/settings/model"
import { createActiveComposerAdapter } from "./adapter"
import { createSessionComposerRegionController } from "./session-composer-region-controller"
import { createSessionQueue } from "./queue"

export function createSessionComposerController(input: {
  controls: Accessor<ComposerControls>
  openFork: Accessor<(() => void) | undefined>
  dock: Parameters<typeof createSessionComposerRegionController>[0]
}) {
  const settings = useSettings()
  const region = createSessionComposerRegionController(input.dock)
  const adapter = createActiveComposerAdapter({
    controls: input.controls,
    disabled: region.disabled,
    openFork: input.openFork,
  })
  const queue = createSessionQueue({
    draft: adapter.state,
    restoreFocus: (cursor) => composer.restoreFocus(cursor),
    working: adapter.working,
    disabled: () => region.disabled() || adapter.submitting(),
    behavior: settings.general.followUpBehavior,
  })
  const composer = createComposerModel(
    { ...adapter, disabled: () => adapter.disabled() || queue.undoing() || queue.saving() },
    { queue },
  )

  return {
    region,
    composer,
    queue,
    drop: {
      active: () => !region.disabled() && composer.state.drag === "active",
    },
  }
}

export type SessionComposerController = ReturnType<typeof createSessionComposerController>
