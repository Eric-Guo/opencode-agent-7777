import { Badge } from "@opencode/ui/badge"
import { Icon } from "@opencode/ui/icon"
import { MenuScroll } from "@opencode/ui/menu-scroll"
import { Popover } from "@opencode/ui/popover"
import { createEffect, For, on, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { TodoPlan } from "./todos"

const icons = {
  failed: "circle-ban-sign",
  pending: "clock",
  in_progress: "arrow-right",
  completed: "circle-check",
  cancelled: "circle-ban-sign",
} as const

export function SessionTodoPill(props: { plan: TodoPlan; onRetire: VoidFunction }) {
  let trigger!: HTMLButtonElement
  // When a plan finishes, the popover and its normal focus target disappear together.
  onCleanup(() => {
    if (document.activeElement !== trigger && trigger.getAttribute("aria-expanded") !== "true") return
    queueMicrotask(() => {
      if (document.activeElement === document.body) props.onRetire()
    })
  })
  const language = useLanguage()
  const label = () => language.plural("session.todo.label", props.plan.todos.length, { done: props.plan.done })
  return (
    <div data-component="session-todo-pill" class="mx-auto mb-2 flex max-w-[1120px]">
      <Popover
        placement="top-start"
        gutter={8}
        title={label()}
        class="w-[380px] !max-w-[calc(100vw-28px)] [&_[data-slot=popover-body]]:!p-2"
        triggerAs="button"
        triggerProps={{
          ref: (element) => (trigger = element),
          type: "button",
          title: props.plan.current.content,
          class:
            "h-[30px] min-w-0 max-w-full items-center gap-2 rounded-full border border-v2-border-border-base bg-v2-background-bg-layer-01 px-3 text-12-regular hover:border-v2-border-border-strong focus-visible:outline-2 focus-visible:outline-v2-border-border-focus",
        }}
        trigger={
          <>
            <Icon name="checklist" class="shrink-0 text-v2-icon-icon-muted" />
            <span class="sr-only">{label()}</span>
            <span class="max-w-[260px] truncate" dir="auto">
              {props.plan.current.content}
            </span>
            <Show when={props.plan.more > 0}>
              <Badge dir="ltr" class="shrink-0">
                <span aria-hidden="true">+{props.plan.more}</span>
                <span class="sr-only">{language.t("session.todo.moreInProgress", { count: props.plan.more })}</span>
              </Badge>
            </Show>
            <span class="shrink-0 text-v2-text-text-muted tabular-nums" aria-hidden="true">
              {props.plan.done}/{props.plan.todos.length}
            </span>
          </>
        }
      >
        <TodoList plan={props.plan} />
      </Popover>
    </div>
  )
}

function TodoList(props: { plan: TodoPlan }) {
  const language = useLanguage()
  let list!: HTMLDivElement
  createEffect(
    on(
      () => props.plan.todos.indexOf(props.plan.current),
      () => {
        const active = list.querySelector('[aria-current="step"]')
        if (!active) return
        const row = active.getBoundingClientRect()
        const viewport = list.getBoundingClientRect()
        if (row.top < viewport.top || row.bottom > viewport.bottom)
          list.scrollTop += row.top - viewport.top - Math.max(0, (viewport.height - row.height) / 2)
      },
    ),
  )
  return (
    <MenuScroll class="max-h-[min(232px,40vh)]" viewportRef={(element) => (list = element)}>
      <ol class="m-0 list-none p-0">
        <For each={props.plan.todos}>
          {(todo) => (
            <li
              data-slot="session-todo-row"
              data-status={todo.status}
              aria-current={todo === props.plan.current ? "step" : undefined}
              class="flex items-start gap-2 rounded-md px-2 py-1 text-13-regular leading-5"
              classList={{
                "bg-v2-overlay-simple-overlay-hover text-v2-text-text-base": todo.status === "in_progress",
                "text-v2-text-text-muted": todo.status !== "in_progress",
              }}
            >
              <Icon name={icons[todo.status]} class="mt-0.5 shrink-0" />
              <span class="sr-only">{language.t(`session.todo.${todo.status}`)}</span>
              <span
                dir="auto"
                class="min-w-0 [overflow-wrap:anywhere]"
                classList={{ "line-through": todo.status === "completed" || todo.status === "cancelled" }}
              >
                {todo.content}
              </span>
            </li>
          )}
        </For>
      </ol>
    </MenuScroll>
  )
}
