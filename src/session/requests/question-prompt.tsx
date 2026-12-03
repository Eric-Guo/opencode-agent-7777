import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Keybind } from "@opencode/ui/keybind"
import { DockPrompt } from "@opencode/session-ui/dock-prompt"
import { makeEventListener } from "@solid-primitives/event-listener"
import { For, Show, createSignal, createUniqueId, onCleanup, onMount, type Component } from "solid-js"
import { useI18n } from "@opencode/ui/context/i18n"

import { usesMacShortcuts } from "@/runtime/platform/keyboard"
import { isQuestionBackKey, questionKey } from "./question-keys"
import type { QuestionDraftHandle } from "./question-drafts"
import { createQuestionState, type QuestionPromptQuestion } from "./question-state"

export type { QuestionPromptQuestion } from "./question-state"

export type QuestionPromptProps = {
  draft?: QuestionDraftHandle
  questions: readonly QuestionPromptQuestion[]
  responding: boolean
  progress: (current: number, total: number) => string
  toggleLabel: (collapsed: boolean) => string
  onReply: (answer: Record<string, string | string[]>) => void
  onReject: () => void
}

function Mark(props: { multi: boolean; picked: boolean; onClick?: (event: MouseEvent) => void }) {
  return (
    <span data-slot="question-option-check" aria-hidden="true" onClick={props.onClick}>
      <span data-slot="question-option-box" data-type={props.multi ? "checkbox" : "radio"} data-picked={props.picked}>
        <Show when={props.multi} fallback={<span data-slot="question-option-radio-dot" />}>
          <Icon name="check-small" size="small" />
        </Show>
      </span>
    </span>
  )
}

function NumberHint(props: { shortcut?: string; picked: boolean }) {
  return (
    <Show when={props.shortcut}>
      {(key) => (
        <Keybind
          keys={[key()]}
          variant={props.picked ? "outline" : "neutral"}
          data-slot="question-option-shortcut"
          aria-hidden="true"
        />
      )}
    </Show>
  )
}

function Option(props: {
  multi: boolean
  picked: boolean
  label: string
  shortcut?: string
  description?: string
  disabled: boolean
  ref?: (el: HTMLButtonElement) => void
  onFocus?: VoidFunction
  onClick: VoidFunction
}) {
  return (
    <button
      type="button"
      ref={props.ref}
      data-slot="question-option"
      data-picked={props.picked}
      role={props.multi ? "checkbox" : "radio"}
      aria-checked={props.picked}
      aria-keyshortcuts={props.shortcut}
      disabled={props.disabled}
      onFocus={props.onFocus}
      onClick={props.onClick}
    >
      <Mark multi={props.multi} picked={props.picked} />
      <span data-slot="question-option-main">
        <span data-slot="option-label">{props.label}</span>
        <Show when={props.description}>
          <span data-slot="option-description">{props.description}</span>
        </Show>
      </span>
      <NumberHint shortcut={props.shortcut} picked={props.picked} />
    </button>
  )
}

// Each mount owns its editing, focus and collapse state.
export const QuestionPrompt: Component<QuestionPromptProps> = (props) => {
  const i18n = useI18n()
  const [collapsed, setCollapsed] = createSignal(false)
  const optionsID = createUniqueId()
  const mac = usesMacShortcuts()
  let dock!: HTMLDivElement

  let customRef: HTMLButtonElement | undefined
  const optsRef: HTMLButtonElement[] = []
  let focusFrame: number | undefined
  let customTimer: ReturnType<typeof setTimeout> | undefined
  const model = createQuestionState({
    draft: props.draft,
    questions: () => props.questions,
    responding: () => props.responding,
    onReply: (answer) => props.onReply(answer),
    onFocus(index) {
      if (focusFrame !== undefined) cancelAnimationFrame(focusFrame)
      focusFrame = requestAnimationFrame(() => {
        focusFrame = undefined
        if (collapsed()) return
        const element = index === model.options().length ? customRef : optsRef[index]
        element?.focus()
      })
    },
  })
  onCleanup(() => {
    if (focusFrame !== undefined) cancelAnimationFrame(focusFrame)
    clearTimeout(customTimer)
  })

  const summary = () => props.progress(Math.min(model.state.tab + 1, model.total()), model.total())
  const customLabel = () => i18n.t("ui.messagePart.option.typeOwnAnswer")
  const customPlaceholder = () => i18n.t("ui.question.custom.placeholder")
  const sending = () => props.responding
  const optionShortcut = (index: number) => (index < 9 ? String(index + 1) : undefined)
  const customShortcut = () => optionShortcut(model.options().length)

  onMount(() => {
    const scope = dock.closest('[data-component="session-screen"]') ?? dock
    const view = dock.ownerDocument.defaultView
    if (!view) return
    let handledBack = false
    // Listen after the focused control handles the event. Portaled dialogs and the embedding host own their keys.
    makeEventListener(view, "keydown", (event) => {
      if (!isQuestionBackKey(event, mac)) return
      const target = event.target
      if (!(target instanceof Element) || !scope.contains(target)) return
      if (
        !dock.contains(target) &&
        target.closest(
          'input, textarea, select, [contenteditable], [data-component="dock-prompt"], [role="dialog"], [role="menu"], [role="listbox"], [aria-haspopup][aria-expanded="true"]',
        )
      )
        return
      if (!event.repeat) handledBack = model.state.tab > 0
      if (!handledBack) return
      event.preventDefault()
      if (!event.repeat) model.back()
    })
  })

  const nav = (event: KeyboardEvent) => {
    const target = event.target instanceof HTMLElement ? event.target : undefined
    const zone = target?.closest('[data-slot="question-custom-input"]')
      ? "input"
      : target?.closest('[data-slot="question-options"]')
        ? "options"
        : "other"
    const intent = questionKey(event, {
      zone,
      editing: model.state.editing,
      choiceCount: collapsed() || sending() ? 0 : model.options().length + 1,
    })
    if (!intent) return
    event.preventDefault()
    switch (intent.type) {
      case "dismiss":
        return props.onReject()
      case "advance":
        if (!collapsed()) model.next()
        return
      case "commit":
      case "close-custom":
        return model.closeCustom()
      case "move":
        return model.moveFocus(intent.step)
      case "edge":
        return model.focus(intent.to === "first" ? 0 : model.options().length)
      case "pick": {
        const option = model.options()[intent.index]
        if (!option) return model.toggleCustom()
        model.selectOption(option.value)
        return model.focus(intent.index)
      }
    }
  }

  const resizeInput = (element: HTMLTextAreaElement) => {
    element.style.height = "0px"
    element.style.height = `${element.scrollHeight}px`
  }
  const focusCustom = (element: HTMLTextAreaElement) => {
    clearTimeout(customTimer)
    customTimer = setTimeout(() => {
      if (!element.isConnected) return
      element.focus()
      resizeInput(element)
    }, 0)
  }
  const toggleCustomMark = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    model.toggleCustom()
  }

  return (
    <DockPrompt
      kind="question"
      ref={(el) => (dock = el)}
      onKeyDown={nav}
      header={
        <>
          <div data-slot="question-header-top">
            <div data-slot="question-header-title">{summary()}</div>
            <IconButton
              data-slot="question-toggle"
              variant="ghost"
              size="small"
              icon={<Icon name="chevron-down" size="small" classList={{ "rotate-180": !collapsed() }} />}
              aria-label={props.toggleLabel(collapsed())}
              title={props.toggleLabel(collapsed())}
              aria-controls={optionsID}
              aria-expanded={!collapsed()}
              disabled={sending()}
              onClick={() => setCollapsed((value) => !value)}
            />
          </div>
          <Show when={model.total() > 1}>
            <div data-slot="question-progress" class="flex-wrap">
              <For each={props.questions}>
                {(_, i) => (
                  <button
                    type="button"
                    data-slot="question-progress-segment"
                    data-active={i() === model.state.tab}
                    data-answered={model.answered(i())}
                    disabled={sending()}
                    onClick={() => model.jump(i())}
                    aria-label={`${i18n.t("ui.tool.questions")} ${i() + 1}`}
                    aria-current={i() === model.state.tab ? "step" : undefined}
                  >
                    <span data-slot="question-progress-bar" aria-hidden="true" />
                  </button>
                )}
              </For>
            </div>
          </Show>
        </>
      }
      footer={
        <>
          <Button type="button" variant="ghost" size="large" disabled={sending()} onClick={props.onReject}>
            {i18n.t("ui.common.dismiss")}
          </Button>
          <div data-slot="question-footer-actions">
            <Show when={model.state.tab > 0}>
              <Button
                type="button"
                variant="neutral"
                size="large"
                disabled={sending()}
                onClick={model.back}
                title={`${i18n.t("ui.common.back")} (${mac ? "⌘[" : "Alt+←"})`}
                aria-keyshortcuts={mac ? "Meta+[" : "Alt+ArrowLeft"}
              >
                {i18n.t("ui.common.back")}
              </Button>
            </Show>
            <Button
              type="button"
              variant={model.last() ? "contrast" : "neutral"}
              size="large"
              disabled={sending()}
              onClick={model.next}
            >
              {model.last() ? i18n.t("ui.common.submit") : i18n.t("ui.common.next")}
            </Button>
          </div>
        </>
      }
    >
      <div data-slot="question-text">{model.question()?.question}</div>
      <Show when={model.multiple()} fallback={<div data-slot="question-hint">{i18n.t("ui.question.singleHint")}</div>}>
        <div data-slot="question-hint">{i18n.t("ui.question.multiHint")}</div>
      </Show>
      <div data-slot="question-options" id={optionsID}>
        <For each={model.options()}>
          {(opt, i) => (
            <Option
              multi={model.multiple()}
              picked={model.picked(opt.value)}
              label={opt.label}
              shortcut={optionShortcut(i())}
              description={opt.description}
              disabled={sending()}
              ref={(el) => (optsRef[i()] = el)}
              onFocus={() => model.trackFocus(i())}
              onClick={() => model.selectOption(opt.value)}
            />
          )}
        </For>

        <Show
          when={model.state.editing}
          fallback={
            <button
              type="button"
              ref={customRef}
              data-slot="question-option"
              data-custom="true"
              data-picked={model.customSelected()}
              role={model.multiple() ? "checkbox" : "radio"}
              aria-checked={model.customSelected()}
              aria-keyshortcuts={customShortcut()}
              disabled={sending()}
              onFocus={() => model.trackFocus(model.options().length)}
              onClick={model.openCustom}
            >
              <Mark multi={model.multiple()} picked={model.customSelected()} onClick={toggleCustomMark} />
              <span data-slot="question-option-main">
                <span data-slot="option-label">{customLabel()}</span>
                <span data-slot="option-description">{model.customValue() || customPlaceholder()}</span>
              </span>
              <NumberHint shortcut={customShortcut()} picked={model.customSelected()} />
            </button>
          }
        >
          <div
            data-slot="question-option"
            data-custom="true"
            data-picked={model.customSelected()}
            role={model.multiple() ? "checkbox" : "radio"}
            aria-checked={model.customSelected()}
            onMouseDown={(event) => {
              if (sending()) {
                event.preventDefault()

                return
              }

              if (event.target instanceof HTMLTextAreaElement) return
              const input = event.currentTarget.querySelector('[data-slot="question-custom-input"]')

              if (input instanceof HTMLTextAreaElement) input.focus()
            }}
          >
            <Mark multi={model.multiple()} picked={model.customSelected()} onClick={toggleCustomMark} />
            <span data-slot="question-option-main">
              <span data-slot="option-label">{customLabel()}</span>
              <textarea
                ref={focusCustom}
                data-slot="question-custom-input"
                placeholder={customPlaceholder()}
                value={model.customValue()}
                rows={1}
                disabled={sending()}
                onInput={(event) => {
                  model.updateCustom(event.currentTarget.value)
                  resizeInput(event.currentTarget)
                }}
              />
            </span>
          </div>
        </Show>
      </div>
    </DockPrompt>
  )
}
