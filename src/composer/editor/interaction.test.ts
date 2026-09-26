import { describe, expect, mock, test } from "bun:test"
import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { renderToString } from "solid-js/web"
import { Skill } from "@opencode/schema/skill"
import { installDOM } from "@/test/dom"
import type { ComposerPersistedState } from "../types"
import { createComposerEditor, shouldHandlePasteAsAttachment } from "./interaction"
import { createComposerHistory } from "../history/store"
import { renderComposerEditor, setCursorPosition } from "./dom"

describe("attachment focus", () => {
  test.each([
    "input",
    "picker",
    "canceled",
    "browser-menu",
    "browser-canceled",
    "unsupported",
    "failed",
    "session",
    "dialog",
    "unmounted",
  ] as const)("restores typing focus only for the current composer after %s completion", async (source) => {
    const cleanup = installDOM()
    const globals = ["requestAnimationFrame"] as const
    const previous = globals.map((name) => Object.getOwnPropertyDescriptor(globalThis, name))
    const frames: FrameRequestCallback[] = []
    Object.defineProperties(globalThis, {
      requestAnimationFrame: { configurable: true, value: (callback: FrameRequestCallback) => frames.push(callback) },
    })
    let finish!: () => void
    const pending = new Promise<void>((resolve) => (finish = resolve))
    let identity = "first"
    let dialog = false
    let close: (() => void) | undefined
    const browser = source === "browser-menu" || source === "browser-canceled"
    const target = document.createElement("div")
    target.textContent = "draft"
    target.focus = mock(() => {})
    document.body.append(target)
    const onError = mock(() => {})
    let editor!: ReturnType<typeof createComposerEditor>
    try {
      renderToString(() => {
        editor = createComposerEditor({
          store: createStore<ComposerPersistedState>({
            prompt: [{ type: "text", content: "draft", start: 0, end: 5 }],
            cursor: 3,
            context: { items: [] },
          }),
          identity: () => identity,
          commands: () => [],
          context: () => [],
          searchContextFiles: () => [],
          attachments: {
            directory: () => "",
            isDialogActive: () => dialog,
            warn() {},
            duplicate() {},
            onError,
            store: async () => {
              await pending
              if (source === "failed") throw new Error("read failed")
              return { id: "notes", url: "data:text/plain;base64,bm90ZXM=" }
            },
            picker: browser
              ? undefined
              : async (_options, onFile) => {
                  if (source === "canceled") return pending
                  await onFile(new File(["notes"], "notes.txt"))
                },
          },
          view: { submit: { stopping: () => false, onSubmit() {}, onStop() {} } },
        })
        editor.setEditor(target)
        return ""
      })
      if (browser) {
        editor.setFileInput({ click() {} } as HTMLInputElement)
        editor.attach((callback) => (close = callback))
      }
      const result =
        source === "browser-canceled"
          ? editor.cancelAttachments()
          : source === "picker" || source === "canceled"
            ? editor.attach()
            : (browser ? editor.acceptPickedFiles : editor.addAttachments)([
                new File([source === "unsupported" ? "\0" : "notes"], "notes.txt"),
              ])
      expect(frames).toHaveLength(0)
      if (source === "session") identity = "second"
      if (source === "dialog") dialog = true
      if (source === "unmounted") Object.defineProperty(target, "isConnected", { value: false })
      finish()
      await result
      if (browser) {
        expect(frames).toHaveLength(0)
        expect(close).toBeDefined()
        close!()
      }
      frames.forEach((callback) => callback(0))
      expect(target.focus).toHaveBeenCalledTimes(
        ["input", "picker", "canceled", "browser-menu", "browser-canceled", "unsupported"].includes(source) ? 1 : 0,
      )
      expect(onError).toHaveBeenCalledTimes(source === "failed" ? 1 : 0)
      expect(editor.value()).toBe("draft")
      expect(editor.parts().length).toBe(
        ["failed", "canceled", "browser-canceled", "unsupported", "session", "unmounted"].includes(source) ? 1 : 2,
      )
    } finally {
      cleanup()
      globals.forEach((name, index) => {
        const descriptor = previous[index]
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else delete (globalThis as Partial<typeof globalThis>)[name]
      })
    }
  })
})

test("selecting a command from the add menu preserves selected skills and their shifted offsets", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame")
  Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: () => 1 })
  try {
    renderToString(() => {
      const store = createStore<ComposerPersistedState>({
        prompt: [
          {
            type: "skill",
            id: Skill.ID.make("review"),
            name: Skill.Name.make("Review"),
            content: "@review",
            start: 0,
            end: 7,
          },
          { type: "text", content: " this", start: 7, end: 12 },
        ],
        cursor: 12,
        context: { items: [] },
      })
      const editor = createComposerEditor({
        store,
        commands: () => [],
        context: () => [],
        searchContextFiles: () => [],
        view: { submit: { stopping: () => false, onSubmit() {}, onStop() {} } },
      })
      editor.openCommands()
      expect(editor.state.popover.type).toBe("command-menu")
      editor.dispatch({ type: "popover.select", item: { id: "custom.review", kind: "command", label: "/review" } })
      expect(store[0].prompt).toEqual([
        { type: "text", content: "/review ", start: 0, end: 8 },
        {
          type: "skill",
          id: Skill.ID.make("review"),
          name: Skill.Name.make("Review"),
          content: "@review",
          start: 8,
          end: 15,
        },
        { type: "text", content: " this", start: 15, end: 20 },
      ])
      return ""
    })
  } finally {
    if (previous) Object.defineProperty(globalThis, "requestAnimationFrame", previous)
    else
      delete (globalThis as { requestAnimationFrame?: typeof globalThis.requestAnimationFrame }).requestAnimationFrame
  }
})

test("inserts successive workspace files at the cursor without replacing an earlier mention", () => {
  renderToString(() => {
    const store = createStore<ComposerPersistedState>({ prompt: [], cursor: 0, context: { items: [] } })
    const editor = createComposerEditor({
      store,
      commands: () => [],
      context: () => [],
      searchContextFiles: () => [],
      view: { submit: { stopping: () => false, onSubmit() {}, onStop() {} } },
    })
    editor.addFile({ type: "file", path: "one.txt", content: "@one.txt", start: 0, end: 0 })
    editor.addFile({ type: "file", path: "two.txt", content: "@two.txt", start: 0, end: 0 })
    expect(editor.value()).toBe("@one.txt @two.txt ")
    expect(
      editor
        .parts()
        .filter((part) => part.type === "file")
        .map((part) => ({ path: part.path, start: part.start, end: part.end })),
    ).toEqual([
      { path: "one.txt", start: 0, end: 8 },
      { path: "two.txt", start: 9, end: 17 },
    ])
    return ""
  })
})

describe("composer submission admission", () => {
  test("preserves the draft while submission is unavailable and still allows interruption", () => {
    renderToString(() => {
      let available = false
      const store = createStore<ComposerPersistedState>({
        prompt: [{ type: "text", content: "unsent draft", start: 0, end: 12 }],
        context: { items: [] },
      })
      const onSubmit = mock(() => {})
      const onStop = mock(() => {})
      const editor = createComposerEditor({
        store,
        commands: () => [],
        context: () => [],
        searchContextFiles: () => [],
        view: { submit: { available: () => available, enabled: () => true, stopping: () => true, onSubmit, onStop } },
      })
      expect(editor.canSubmit()).toBe(false)
      editor.submit()
      editor.submit({ alternate: true })
      editor.stop()
      expect(onSubmit).not.toHaveBeenCalled()
      expect(onStop).toHaveBeenCalledTimes(1)
      expect(store[0].prompt).toEqual([{ type: "text", content: "unsent draft", start: 0, end: 12 }])
      available = true
      expect(editor.canSubmit()).toBe(true)
      editor.submit()
      expect(onSubmit).toHaveBeenCalledTimes(1)
      return ""
    })
  })

  test("blocks direct submissions while disabled and allows them after enabling", () => {
    renderToString(() => {
      let enabled = false
      const onSubmit = mock(() => {})
      const onStop = mock(() => {})
      const editor = createComposerEditor({
        store: createStore<ComposerPersistedState>({
          prompt: [{ type: "text", content: "unsent draft", start: 0, end: 12 }],
          context: { items: [] },
        }),
        commands: () => [],
        context: () => [],
        searchContextFiles: () => [],
        view: { submit: { enabled: () => enabled, stopping: () => true, onSubmit, onStop } },
      })

      expect(editor.canSubmit()).toBe(false)
      editor.submit()
      editor.submit({ alternate: true })
      expect(onSubmit).not.toHaveBeenCalled()
      editor.stop()
      expect(onStop).toHaveBeenCalledTimes(1)

      enabled = true
      expect(editor.canSubmit()).toBe(true)
      editor.submit()
      expect(onSubmit).toHaveBeenCalledTimes(1)
      return ""
    })
  })
})

describe("composer paste", () => {
  test.each([
    { types: [], native: false, expected: false },
    { types: [], native: true, expected: true },
    { types: ["text/plain"], native: true, expected: false },
    { types: ["text/html"], native: true, expected: false },
    { types: ["text/uri-list"], native: true, expected: false },
  ])("routes clipboard types $types with native image support $native", ({ types, native, expected }) => {
    const clipboard = { types, items: [] } as unknown as DataTransfer
    expect(shouldHandlePasteAsAttachment(clipboard, native)).toBe(expected)
  })

  test("handles files even when text is also on the clipboard", () => {
    const clipboard = { types: ["text/plain", "Files"], items: [{ kind: "file" }] } as unknown as DataTransfer
    expect(shouldHandlePasteAsAttachment(clipboard, false)).toBe(true)
  })

  test("does not swallow an HTML-only paste or request a native clipboard image", () => {
    renderToString(() => {
      const readClipboardImage = mock(async () => null)
      const preventDefault = mock(() => {})
      const editor = createComposerEditor({
        store: createStore<ComposerPersistedState>({ prompt: [], context: { items: [] } }),
        commands: () => [],
        context: () => [],
        searchContextFiles: () => [],
        attachments: {
          directory: () => "",
          isDialogActive: () => false,
          warn() {},
          duplicate() {},
          onError() {},
          readClipboardImage,
        },
        view: { submit: { stopping: () => false, onSubmit() {}, onStop() {} } },
      })
      // A cursor already exists, so attachment capture does not need a browser selection.
      editor.onCursor(0)
      editor.setEditor({} as HTMLElement)
      editor.onPaste({
        clipboardData: { types: ["text/html"], items: [], getData: () => "" },
        preventDefault,
        stopPropagation() {},
      } as unknown as ClipboardEvent)
      expect(preventDefault).not.toHaveBeenCalled()
      expect(readClipboardImage).not.toHaveBeenCalled()
      return ""
    })
  })

  test.each([
    { text: "one line", command: "insertText", value: "one line" },
    { text: "one\r\ntwo\rthree", command: "insertHTML", value: "one\ntwo\nthree" },
    { text: "<b>plain</b> & text\nnext", command: "insertHTML", value: "&lt;b&gt;plain&lt;/b&gt; &amp; text\nnext" },
    { text: "one\n\ntwo\n", command: "insertHTML", value: "one\n\ntwo\n" },
  ])("pastes $text in one native edit", ({ text, command, value }) => {
    const execCommand = mock(() => true)
    const preventDefault = mock(() => {})
    const previous = Object.getOwnPropertyDescriptor(globalThis, "document")
    Object.defineProperty(globalThis, "document", { configurable: true, value: { execCommand } })
    try {
      renderToString(() => {
        const editor = createComposerEditor({
          store: createStore<ComposerPersistedState>({
            prompt: [{ type: "text", content: "", start: 0, end: 0 }],
            context: { items: [] },
          }),
          commands: () => [],
          context: () => [],
          searchContextFiles: () => [],
          view: { submit: { stopping: () => false, onSubmit() {}, onStop() {} } },
        })

        editor.onPaste({ clipboardData: { getData: () => text }, preventDefault } as unknown as ClipboardEvent)

        expect(preventDefault).toHaveBeenCalledTimes(1)
        expect(execCommand).toHaveBeenCalledTimes(1)
        expect(execCommand).toHaveBeenCalledWith(command, false, value)
        return ""
      })
    } finally {
      if (previous) Object.defineProperty(globalThis, "document", previous)
      else delete (globalThis as { document?: typeof globalThis.document }).document
    }
  })
})

describe("composer history navigation", () => {
  test("opens the picker separately from recall and applies the complete selected entry", () => {
    const cleanup = installDOM()
    const previousFrame = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame")
    Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: () => 1 })
    try {
      renderToString(() => {
        const history = createComposerHistory()
        const cards = [{ type: "quote" as const, text: "Saved context" }]
        const prompt: ComposerPersistedState["prompt"] = [
          { type: "agent", name: "explore", content: "@explore", start: 0, end: 8 },
          { type: "text", content: "\nOlder", start: 8, end: 14 },
          {
            type: "image",
            id: "historical",
            filename: "REPORT.PNG",
            mime: "image/png",
            blob: { id: "historical", url: "data:image/png;base64,YQ==" },
          },
        ]
        history.add(prompt, "normal", cards)
        history.add([{ type: "text", content: "newer", start: 0, end: 5 }], "normal")
        const restore = mock(() => {})
        const capture = mock(() => {})
        const onSuggestionSelect = mock(() => {})
        const store = createStore<ComposerPersistedState>({
          prompt: [{ type: "text", content: "unsent", start: 0, end: 6 }],
          cursor: 3,
          context: { items: [] },
        })
        const stop = mock(() => {})
        const editor = createComposerEditor({
          store,
          history: { ...history, capture, restore },
          onSuggestionSelect,
          commands: () => [],
          context: () => [],
          searchContextFiles: () => [],
          view: { submit: { stopping: () => false, working: () => true, onSubmit() {}, onStop: stop } },
        })
        const target = document.createElement("div")
        document.body.append(target)
        editor.setEditor(target)
        renderComposerEditor(target, editor.parts())
        setCursorPosition(target, 3)
        const key = (key: string, extra = {}) => {
          const event = { key, preventDefault: mock(() => {}), ...extra } as unknown as KeyboardEvent
          editor.onKeyDown(event)
          return event
        }

        expect(key("ArrowUp", { shiftKey: true }).preventDefault).not.toHaveBeenCalled()
        expect(editor.hasHistory()).toBeTrue()
        expect(editor.openHistory()).toBeTrue()
        expect(editor.suggestions().map((item) => item.label)).toEqual(["newer", "@explore\nOlder"])
        editor.setQuery("  OLDER  ")
        expect(editor.suggestions().map((item) => item.label)).toEqual(["@explore\nOlder"])
        editor.setQuery("report.png")
        expect(editor.suggestions().map((item) => item.label)).toEqual(["@explore\nOlder"])
        expect(editor.value()).toBe("unsent")
        expect(store[0].cursor).toBe(3)
        expect(key("Escape", { isComposing: true }).preventDefault).not.toHaveBeenCalled()
        expect(editor.state.popover.type).toBe("history")
        expect(key("g", { ctrlKey: true }).preventDefault).toHaveBeenCalledTimes(1)
        expect(stop).not.toHaveBeenCalled()
        expect(capture).not.toHaveBeenCalled()
        expect(restore).not.toHaveBeenCalled()
        expect(editor.value()).toBe("unsent")

        editor.onInput("")
        renderComposerEditor(target, editor.parts())
        setCursorPosition(target, 0)
        expect(key("ArrowUp", { shiftKey: true }).preventDefault).toHaveBeenCalledTimes(1)
        editor.setQuery("absent")
        expect(editor.suggestions()).toEqual([])
        editor.setQuery("report.png")
        expect(editor.dispatch({ type: "popover.select", item: editor.suggestions()[0]! })).toBeTrue()
        expect(store[0].prompt).toEqual(prompt)
        expect(store[0].cursor).toBe(14)
        expect(restore).toHaveBeenCalledTimes(1)
        expect(restore).toHaveBeenCalledWith(cards)
        expect(onSuggestionSelect).not.toHaveBeenCalled()
        return ""
      })
    } finally {
      cleanup()
      if (previousFrame) Object.defineProperty(globalThis, "requestAnimationFrame", previousFrame)
      else
        delete (globalThis as { requestAnimationFrame?: typeof globalThis.requestAnimationFrame }).requestAnimationFrame
    }
  })

  test("recalls older prompts at the boundary and restores the attachment draft", () => {
    const cleanup = installDOM()
    const previousFrame = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame")
    try {
      renderToString(() => {
        const capture = mock(() => ({ model: "original" }))
        const restore = mock(() => {})
        const history = { ...createComposerHistory(), capture, restore }
        history.add([{ type: "text", content: "older", start: 0, end: 5 }], "normal")
        history.add([{ type: "text", content: "newer", start: 0, end: 5 }], "normal")
        const original: ComposerPersistedState["prompt"] = [
          {
            type: "image",
            id: "draft",
            filename: "draft.png",
            mime: "image/png",
            blob: { id: "draft", url: "data:image/png;base64,YQ==" },
          },
        ]
        const store = createStore<ComposerPersistedState>({ prompt: original, cursor: 0, context: { items: [] } })
        const editor = createComposerEditor({
          store,
          history,
          commands: () => [],
          context: () => [],
          searchContextFiles: () => [],
          view: { submit: { stopping: () => false, onSubmit() {}, onStop() {} } },
        })
        let collapsed = true
        const target = document.createElement("div")
        document.body.append(target)
        Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: () => 1 })
        editor.setEditor(target)
        const key = (key: string, extra = {}) => {
          renderComposerEditor(target, editor.parts())
          setCursorPosition(target, store[0].cursor ?? 0)
          if (!collapsed) window.getSelection()!.selectAllChildren(target)
          const event = { key, preventDefault: mock(() => {}), ...extra } as unknown as KeyboardEvent
          editor.onKeyDown(event)
          return event
        }
        expect(key("ArrowUp", { shiftKey: true, altKey: true }).preventDefault).not.toHaveBeenCalled()
        expect(key("ArrowUp", { isComposing: true }).preventDefault).not.toHaveBeenCalled()
        expect(editor.value()).toBe("")
        expect(capture).not.toHaveBeenCalled()
        expect(key("ArrowUp").preventDefault).toHaveBeenCalledTimes(1)
        expect(editor.value()).toBe("newer")
        const snapshot = editor.state.history
        expect(snapshot.type).toBe("browsing")
        expect(key("ArrowUp").preventDefault).toHaveBeenCalledTimes(1)
        expect(editor.value()).toBe("older")
        expect(key("ArrowDown").preventDefault).toHaveBeenCalledTimes(1)
        expect(editor.value()).toBe("newer")
        editor.onCursor(2)
        expect(key("ArrowDown").preventDefault).not.toHaveBeenCalled()
        editor.onCursor(5)
        collapsed = false
        expect(key("ArrowDown").preventDefault).not.toHaveBeenCalled()
        collapsed = true
        expect(key("ArrowDown").preventDefault).toHaveBeenCalledTimes(1)
        expect(store[0].prompt).toEqual([
          {
            type: "image",
            id: "draft",
            filename: "draft.png",
            mime: "image/png",
            blob: { id: "draft", url: "data:image/png;base64,YQ==" },
          },
        ])
        store[1]("prompt", 0, (part) => (part.type === "image" ? { ...part, filename: "changed.png" } : part))
        expect(snapshot).toEqual({
          type: "browsing",
          index: 0,
          saved: {
            prompt: [
              {
                type: "image",
                id: "draft",
                filename: "draft.png",
                mime: "image/png",
                blob: { id: "draft", url: "data:image/png;base64,YQ==" },
              },
            ],
            metadata: { model: "original" },
          },
        })
        expect(capture).toHaveBeenCalledTimes(1)
        expect(restore).toHaveBeenLastCalledWith({ model: "original" })
        expect(history.entries("normal")[0].prompt).toEqual([{ type: "text", content: "newer", start: 0, end: 5 }])
        editor.onInput("unsent text")
        editor.onCursor(0)
        expect(key("ArrowUp").preventDefault).not.toHaveBeenCalled()
        expect(editor.value()).toBe("unsent text")
        return ""
      })
    } finally {
      cleanup()
      if (previousFrame) Object.defineProperty(globalThis, "requestAnimationFrame", previousFrame)
      else
        delete (globalThis as { requestAnimationFrame?: typeof globalThis.requestAnimationFrame }).requestAnimationFrame
    }
  })
})

describe("scheduled editor focus", () => {
  test.each(["current", "superseded", "typing", "scope", "session", "editor", "unmounted", "dispose"] as const)(
    "checks ownership and cancels obsolete frames after %s",
    (change) => {
      const cleanup = installDOM()
      const globals = ["requestAnimationFrame", "cancelAnimationFrame"] as const
      const previous = globals.map((name) => Object.getOwnPropertyDescriptor(globalThis, name))
      const frames: FrameRequestCallback[] = []
      const cancel = mock(() => {})
      Object.defineProperties(globalThis, {
        requestAnimationFrame: { configurable: true, value: (callback: FrameRequestCallback) => frames.push(callback) },
        cancelAnimationFrame: { configurable: true, value: cancel },
      })
      let identity = "first"
      let scope = {}
      const target = document.createElement("div")
      target.textContent = "draft"
      target.focus = mock(() => {})
      document.body.append(target)
      let dispose!: () => void
      try {
        let editor!: ReturnType<typeof createComposerEditor>
        renderToString(() => {
          editor = createRoot((stop) => {
            dispose = stop
            return createComposerEditor({
              store: createStore<ComposerPersistedState>({
                prompt: [{ type: "text", content: "draft", start: 0, end: 5 }],
                cursor: 5,
                context: { items: [] },
              }),
              identity: () => identity,
              scope: () => scope,
              commands: () => [],
              context: () => [],
              searchContextFiles: () => [],
              view: { submit: { stopping: () => false, onSubmit() {}, onStop() {} } },
            })
          })
          return ""
        })
        editor.setEditor(target)
        editor.restoreFocus(1)
        if (change === "superseded") editor.restoreFocus(4)
        if (change === "typing") editor.onInput("draft!")
        if (change === "scope") scope = {}
        if (change === "session") identity = "second"
        if (change === "editor") editor.setEditor(document.createElement("div"))
        if (change === "unmounted") target.remove()
        if (change === "dispose") dispose()
        // Even a callback delivered despite cancellation must be harmless.
        frames.forEach((callback) => callback(0))
        expect(target.focus).toHaveBeenCalledTimes(["current", "superseded"].includes(change) ? 1 : 0)
        if (change === "current" || change === "superseded")
          expect(window.getSelection()?.anchorOffset).toBe(change === "current" ? 1 : 4)
        if (["superseded", "typing", "dispose"].includes(change)) expect(cancel).toHaveBeenCalledTimes(1)
      } finally {
        dispose?.()
        cleanup()
        globals.forEach((name, index) => {
          const descriptor = previous[index]
          if (descriptor) Object.defineProperty(globalThis, name, descriptor)
          else delete (globalThis as Partial<typeof globalThis>)[name]
        })
      }
    },
  )
})

test("persisted mode is current and shell callbacks observe the completed draft change", () => {
  renderToString(() => {
    const store = createStore<ComposerPersistedState>({
      mode: "shell",
      prompt: [{ type: "text", content: "draft", start: 0, end: 5 }],
      context: { items: [] },
    })
    const opened = mock(() => controller.value())
    const closed = mock(() => controller.value())
    const controller = createComposerEditor({
      store,
      commands: () => [],
      context: () => [],
      searchContextFiles: () => [],
      view: {
        shell: { onOpen: opened, onClose: closed },
        submit: { stopping: () => false, onSubmit() {}, onStop() {} },
      },
    })
    expect(controller.mode()).toBe("shell")
    controller.openShell()
    expect(opened).not.toHaveBeenCalled()
    controller.dispatch({ type: "mode.normal" })
    expect(controller.mode()).toBe("normal")
    expect(closed).toHaveBeenCalledTimes(1)
    controller.onInput("!")
    expect(controller.mode()).toBe("shell")
    expect(opened.mock.results[0]?.value).toBe("")
    store[1]("mode", "normal")
    expect(controller.mode()).toBe("normal")
    return ""
  })
})
