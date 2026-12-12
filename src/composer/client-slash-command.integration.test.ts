import { expect, mock, test } from "bun:test"
import { renderToString } from "solid-js/web"
import { translateSync } from "@/runtime/i18n/language"
import { installDOM } from "@/test/dom"
import { createPromptState } from "./state"
import { createClientSlashCommands } from "./client-slash-command"
import { createComposerEditor } from "./editor/interaction"

function fixture(run: (fixture: ReturnType<typeof setup>) => void, trigger = "export") {
  const cleanup = installDOM()
  const previous = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame")
  Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: () => 1 })
  try {
    renderToString(() => {
      run(setup(trigger))
      return ""
    })
  } finally {
    if (previous) Object.defineProperty(globalThis, "requestAnimationFrame", previous)
    else Reflect.deleteProperty(globalThis, "requestAnimationFrame")
    cleanup()
  }
}

function setup(trigger: string) {
  const draft = createPromptState({
    prompt: `/${trigger}`,
    attachments: [{ id: "image", filename: "test.png", mime: "image/png", url: "data:image/png;base64,aGVsbG8=" }],
  })
  const action = mock(() => {})
  const submit = mock((_options: { delivery: string }) => {})
  const error = mock(() => {})
  const command = {
    id: `session.${trigger}`,
    trigger,
    title: trigger,
    onSelect: action,
    whenServerMissing: trigger === "compact",
  }
  const commands = createClientSlashCommands({
    commands: () => [command],
    catalog: { commands: [], commandStatus: trigger === "compact" ? "ready" : "loading" },
    draft,
    beforeSelect: () => controller.resetHistory(),
    onError: error,
    t: translateSync,
  })
  const controller = createComposerEditor({
    store: draft.store,
    commands: commands.suggestions,
    context: () => [],
    searchContextFiles: () => [],
    onSuggestionSelect: (item) => commands.select(item.id),
    view: {
      submit: {
        stopping: () => false,
        onSubmit: () => {
          const request = commands.submit(draft.current())
          if (request) submit({ delivery: "steer", ...request })
        },
        onStop() {},
      },
    },
  })
  return {
    draft,
    action,
    submit,
    error,
    controller,
    option: { ...command, kind: "command" as const, label: `/${trigger}` },
  }
}

test.each(["export", "context", "compact"])("submits /%s locally, preserving attachments and cards", (trigger) => {
  fixture(({ draft, action, submit, controller }) => {
    const attachments = draft.capture().attachments
    draft.addCard({ type: "quote", text: "Keep this", comment: "For later" })
    controller.submit()
    expect(action).toHaveBeenCalledTimes(1)
    expect(submit).not.toHaveBeenCalled()
    expect(draft.current()).toBe("")
    expect(draft.attachments()).toEqual(attachments)
    expect(draft.capture().cards).toEqual([{ type: "quote", text: "Keep this", comment: "For later" }])
  }, trigger)
})

test.each(["export", "context", "compact"])(
  "rejects unexpected /%s arguments without sending or clearing the draft",
  (trigger) => {
    fixture(({ draft, action, submit, error, controller }) => {
      draft.set(`/${trigger} keep this text`)
      controller.submit()
      expect(action).not.toHaveBeenCalled()
      expect(submit).not.toHaveBeenCalled()
      expect(error).toHaveBeenCalledWith(`/${trigger} does not take arguments. Your draft has been kept.`)
      expect(draft.current()).toBe(`/${trigger} keep this text`)
    }, trigger)
  },
)

test.each(["export", "context", "compact"])(
  "selecting the inline /%s suggestion executes locally and preserves attachments",
  (trigger) => {
    fixture(({ draft, action, submit, controller, option }) => {
      controller.onInput(`/${trigger.slice(0, 3)}`)
      const attachments = draft.capture().attachments
      controller.dispatch({ type: "popover.select", item: option })
      expect(action).toHaveBeenCalledTimes(1)
      expect(submit).not.toHaveBeenCalled()
      expect(draft.current()).toBe("")
      expect(draft.attachments()).toEqual(attachments)
    }, trigger)
  },
)

test.each(["export", "context", "compact"])(
  "selecting /%s from the command menu preserves an existing draft and its mentions",
  (trigger) => {
    fixture(({ draft, action, submit, controller, option }) => {
      draft.restore({
        prompt: "@notes.md review this",
        attachments: [],
        references: [{ type: "file", path: "notes.md", content: "@notes.md", start: 0, end: 9 }],
      })
      controller.openCommands()
      controller.dispatch({ type: "popover.select", item: option })
      expect(action).toHaveBeenCalledTimes(1)
      expect(submit).not.toHaveBeenCalled()
      expect(draft.capture()).toEqual({
        prompt: "@notes.md review this",
        attachments: [],
        references: [{ type: "file", path: "notes.md", content: "@notes.md", start: 0, end: 9 }],
      })
    }, trigger)
  },
)

test("ordinary prompts still use the server submission path", () => {
  fixture(({ draft, action, submit, controller }) => {
    draft.set("Explain this code")
    controller.submit()
    expect(action).not.toHaveBeenCalled()
    expect(submit).toHaveBeenCalledWith({ delivery: "steer" })
  })
})
