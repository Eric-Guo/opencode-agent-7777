import { createUniqueId, For, Show, onCleanup } from "solid-js"
import { RestrictToVerticalAxis } from "@dnd-kit/abstract/modifiers"
import {
  Accessibility,
  Feedback,
  PointerActivationConstraints,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/dom"
import { RestrictToElement } from "@dnd-kit/dom/modifiers"
import { OptimisticSortingPlugin, SortableKeyboardPlugin } from "@dnd-kit/dom/sortable"
import { DOMRectangle } from "@dnd-kit/dom/utilities"
import { DragDropProvider, DragOverlay, PointerSensor } from "@dnd-kit/solid"
import { useSortable } from "@dnd-kit/solid/sortable"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Tooltip } from "@opencode/ui/tooltip"
import { useLanguage } from "@/runtime/i18n/language"
import type { SessionQueueView } from "./queue"

export function SessionQueuePanel(props: { queue: SessionQueueView }) {
  return (
    <Show when={props.queue.rows().length > 0}>
      <QueueList queue={props.queue} />
    </Show>
  )
}

function QueueList(props: { queue: SessionQueueView }) {
  const language = useLanguage()
  const instructions = createUniqueId()
  let list!: HTMLDivElement
  let pickup:
    | { attempt: NonNullable<ReturnType<SessionQueueView["beginReorder"]>>; keys: string[]; keyboardIndex?: number }
    | undefined
  let disposed = false

  onCleanup(() => {
    pickup = undefined
    disposed = true
  })

  const rows = () => {
    const entries = props.queue.rows().slice()
    const focused = document.activeElement
    // Moving a keyed row in the DOM can blur its control even when the node survives.
    if (focused instanceof HTMLElement && list?.contains(focused)) {
      queueMicrotask(() => {
        if (!disposed && document.activeElement === document.body && list.contains(focused)) {
          focused.focus({ preventScroll: true })
        }
      })
    }
    return entries
  }

  const position = (key: unknown) => {
    const keys = pickup?.keys
    const index = keys?.findIndex((id) => id === key) ?? -1
    if (!keys || index < 0) return
    return language.t("session.queue.reorderPosition", { position: index + 1, count: keys.length })
  }

  return (
    <div
      data-component="session-queue-panel"
      class="relative z-0 mx-auto -mb-3 max-w-[1120px] rounded-xl bg-v2-background-bg-base px-1.5 pt-1.5 pb-[18px] shadow-[inset_0_0_0_0.5px_var(--v2-border-border-base)]"
    >
      <Show when={props.queue.rows().length > 3}>
        <div class="px-1.5 pt-1 pb-px text-[11px] font-[530] leading-4 text-v2-text-text-muted">
          {language.plural("session.queue.count", props.queue.rows().length)}
        </div>
      </Show>
      <span id={instructions} class="sr-only">
        {language.t("session.queue.reorderInstructions")}
      </span>
      <DragDropProvider
        sensors={(defaults) => [
          ...defaults.filter((sensor) => sensor !== PointerSensor),
          PointerSensor.configure({
            activationConstraints: [new PointerActivationConstraints.Distance({ value: 4 })],
          }),
        ]}
        modifiers={[RestrictToVerticalAxis, RestrictToElement.configure({ element: () => list })]}
        plugins={(defaults) => [
          ...defaults.filter((plugin) => plugin !== Accessibility && plugin !== Feedback),
          Feedback.configure({
            dropAnimation: null,
            feedback: (_source, manager) =>
              manager.dragOperation.activatorEvent instanceof KeyboardEvent ? "none" : "default",
          }),
          Accessibility.configure({
            announcements: {
              dragstart: ({ operation }: DragStartEvent) => position(operation.source?.id),
              dragover: ({ operation }: DragOverEvent) => position(operation.target?.id),
              dragend: ({ canceled }: DragEndEvent) =>
                canceled ? language.t("session.queue.reorderCanceled") : undefined,
            },
          }),
        ]}
        onBeforeDragStart={(event) => {
          const attempt = props.queue.beginReorder()
          if (!attempt) {
            event.preventDefault()
            return
          }
          const keys = props.queue.rows().map((row) => row.key)
          const source = keys.findIndex((key) => key === event.operation.source?.id)
          if (source < 0) {
            event.preventDefault()
            return
          }
          pickup = {
            attempt,
            keys,
            keyboardIndex: event.operation.activatorEvent instanceof KeyboardEvent ? source : undefined,
          }
        }}
        onDragStart={({ operation }, manager) => {
          const source = operation.source
          if (pickup?.keyboardIndex === undefined || !source?.element) return
          manager.collisionObserver.disable()
          // The default keyboard sensor needs a measured source even without floating feedback.
          manager.dragOperation.shape = new DOMRectangle(source.element)
          source.status = "dragging"
        }}
        onDragMove={(event, manager) => {
          if (pickup?.keyboardIndex === undefined) return
          // Keep the focused handle in its row while the keyboard chooses a destination.
          event.preventDefault()
          const next = pickup.keyboardIndex + Math.sign(event.by?.y ?? 0)
          const key = pickup.keys[next]
          if (key === undefined || next === pickup.keyboardIndex) return
          const target = manager.registry.droppables.get(key)?.element
          if (!target) return
          pickup.keyboardIndex = next
          target.scrollIntoView({ block: "nearest" })
          void manager.actions.setDropTarget(key)
        }}
        onDragEnd={({ canceled, operation }, manager) => {
          const gesture = pickup
          pickup = undefined
          if (!gesture) return
          if (gesture.keyboardIndex !== undefined) {
            if (operation.source) operation.source.status = "idle"
            manager.collisionObserver.enable()
          }
          if (canceled) return
          const { attempt, keys, keyboardIndex } = gesture
          const from = keys.findIndex((key) => key === operation.source?.id)
          const to = keyboardIndex ?? keys.findIndex((key) => key === operation.target?.id)
          if (from < 0 || to < 0 || from === to) return
          const after = [...attempt.before]
          after.splice(to, 0, ...after.splice(from, 1))
          void attempt.reorder(after)
        }}
      >
        <div ref={list} class="flex max-h-[134px] flex-col gap-px overflow-y-auto">
          <For each={rows()}>
            {(row, index) => <QueueRow queue={props.queue} row={row} index={index()} instructions={instructions} />}
          </For>
        </div>
        <DragOverlay
          dropAnimation={null}
          disabled={(source) => source?.manager?.dragOperation.activatorEvent instanceof KeyboardEvent}
        >
          {(source) => {
            const row = () => props.queue.rows().find((row) => row.key === source.id)
            return (
              <div
                aria-hidden="true"
                class="pointer-events-none truncate rounded-md bg-v2-background-bg-layer-01 px-2 py-1 text-[13px] text-v2-text-text-base shadow-sm"
              >
                {row()?.text || language.plural("session.queue.attachments", row()?.attachments ?? 0)}
              </div>
            )
          }}
        </DragOverlay>
      </DragDropProvider>
    </div>
  )
}

function QueueRow(props: {
  queue: SessionQueueView
  row: ReturnType<SessionQueueView["rows"]>[number]
  index: number
  instructions: string
}) {
  const language = useLanguage()
  const row = props.row
  const queue = props.queue
  const label = () => row.text || language.plural("session.queue.attachments", row.attachments)
  const sortable = useSortable({
    id: row.key,
    get index() {
      return props.index
    },
    get disabled() {
      return !queue.canReorder()
    },
    // Keep Solid in charge of row order through cancel, refresh, and settlement.
    plugins: (defaults) =>
      defaults.filter((plugin) => plugin !== OptimisticSortingPlugin && plugin !== SortableKeyboardPlugin),
  })

  return (
    <div
      ref={sortable.ref}
      data-component="session-queue-row"
      class="flex h-8 shrink-0 items-center gap-2 rounded-md px-2 py-1"
      classList={{
        "bg-v2-background-bg-layer-01": queue.editing() === row.id || sortable.isDropTarget(),
        "opacity-60": sortable.isDragSource(),
      }}
    >
      <button
        ref={sortable.handleRef}
        type="button"
        data-action="session-queue-reorder"
        aria-label={language.t("session.queue.reorder", { prompt: label() })}
        aria-describedby={props.instructions}
        tabIndex={queue.canReorder() ? 0 : -1}
        class="grid size-6 shrink-0 touch-none place-content-center rounded-md aria-disabled:opacity-40"
        classList={{ "cursor-grab": queue.canReorder() }}
      >
        <span aria-hidden="true" class="grid grid-cols-2 gap-0.5">
          <For each={[0, 1, 2, 3, 4, 5]}>{() => <span class="size-0.5 rounded-full bg-current" />}</For>
        </span>
      </button>
      <button
        type="button"
        dir="auto"
        data-action="session-queue-edit"
        aria-pressed={queue.editing() === row.id}
        aria-label={language.t("session.queue.edit", { prompt: label() })}
        disabled={queue.busy()}
        class="min-w-0 flex-1 truncate text-start text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-base enabled:cursor-pointer"
        onClick={() => queue.edit(row.id)}
      >
        {row.text || (row.attachments ? language.plural("session.queue.attachments", row.attachments) : "")}
      </button>
      <Show when={row.text && row.attachments}>
        <span class="shrink-0 text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
          {language.plural("session.queue.attachments", row.attachments)}
        </span>
      </Show>
      <Tooltip placement="top" inactive={!queue.working()} value={language.t("session.queue.steerTooltip")}>
        <Button
          data-action="session-queue-steer"
          type="button"
          size="small"
          variant="ghost-faint"
          icon="arrow-up"
          disabled={queue.busy()}
          class="shrink-0 ![font-weight:530]"
          onClick={() => void queue.steer(row.id)}
        >
          {queue.working() ? language.t("ui.promptInput.steer") : language.t("ui.promptInput.send")}
        </Button>
      </Tooltip>
      <Tooltip placement="top" value={language.t("session.queue.undo")}>
        <IconButton
          data-action="session-queue-undo"
          type="button"
          size="small"
          variant="ghost-muted"
          icon={<Icon name="arrow-undo-down" />}
          disabled={queue.busy()}
          aria-label={language.t("session.queue.undo")}
          onClick={() => void queue.undo(row.id)}
        />
      </Tooltip>
      <Tooltip placement="top" value={language.t("session.queue.remove")}>
        <IconButton
          data-action="session-queue-remove"
          type="button"
          size="small"
          variant="ghost-muted"
          icon={<Icon name="outline-xmark" />}
          disabled={queue.busy()}
          aria-label={language.t("session.queue.remove")}
          onClick={() => void queue.remove(row.id)}
        />
      </Tooltip>
    </div>
  )
}
