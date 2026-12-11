import { For, Show, onMount, onCleanup } from "solid-js"
import { Schema } from "effect"
import { createStore } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import { Badge } from "@opencode/ui/badge"
import { Icon } from "@opencode/ui/icon"
import type { Terminal } from "@xterm/xterm"
import type { TaskDetail } from "@cybros/agent"
import type { ManagementClient } from "./client"
import { request, RequestError } from "../nexus/controller"
import { FieldRow } from "./fields"
import { terminalConnection } from "./terminal-connection"
import { terminalProgramStatus, type ProgramStatus } from "./terminal-program-status"
import { terminalEnded } from "./terminal-stream"
import { storageGet, storageSet, storageRemove } from "../runtime/persistence/storage"
import { SettingsPanelHeader, SettingsSection } from "@/settings/section"
import { SettingsRow } from "@/settings/row"
import "@xterm/xterm/css/xterm.css"

type Target = { run: string; task: string }

type Row = Target & { status: string; created: string | null }

type Runner = { public_id: string; display_name: string | null; tools: string[] }

type TerminalDetail = TaskDetail & { writable?: boolean }

export function Terminals(props: { client: ManagementClient; target?: Target; onAttach?(target: Target): void }) {
  const c = props.client
  const scope = c.scope()
  const storageKey = "nexus.terminal.create:" + scope
  const pending = Schema.decodeUnknownOption(
    Schema.fromJsonString(Schema.Struct({ runner: Schema.NonEmptyString, key: Schema.NonEmptyString })),
  )(storageGet(storageKey, "tab") ?? "null")
  const [s, set] = createStore({
    rows: [] as Row[],
    next: null as string | null,
    target: props.target ?? (null as Target | null),
    runners: [] as Runner[],
    runner: c.chat.s.connection?.runner ?? "",
    intent: pending._tag === "Some" ? pending.value : undefined,
  })

  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const attach = (target: Target) => {
    if (disposed || scope !== c.scope()) return
    if (props.onAttach) props.onAttach(target)
    else set("target", target)
  }

  const refresh = async (after?: string) => {
    const [page, catalog] = await Promise.all([
      request<{ items: Row[]; next: string | null }>(
        "/terminals" + (after ? "?after=" + encodeURIComponent(after) : ""),
        scope,
      ),
      c.extension<{ runners: Runner[] }>("runners"),
    ])
    const runners = catalog.runners.filter((row) => row.tools.includes("terminal"))
    set("runners", runners)
    if (!runners.some((row) => row.public_id === s.runner)) set("runner", runners[0]?.public_id ?? "")

    set({ rows: after ? [...s.rows, ...page.items] : page.items, next: page.next })
  }

  const create = async () => {
    const intent = s.intent ?? { runner: s.runner, key: crypto.randomUUID() }
    storageSet(storageKey, JSON.stringify(intent), "tab")
    set("intent", intent)
    const target = await request<Target>("/terminals", scope, { action: "create", ...intent }).catch(
      (error: unknown) => {
        if (error instanceof RequestError && [403, 404, 409].includes(error.status)) {
          storageRemove(storageKey, "tab")
          set("intent", undefined)
        }
        throw error
      },
    )
    storageRemove(storageKey, "tab")
    set("intent", undefined)
    attach(target)
    if (!disposed && scope === c.scope()) await refresh()
  }

  onMount(() => void c.perform(() => refresh()))

  return (
    <section>
      <SettingsPanelHeader
        title="Terminals"
        description="A terminal runs on its selected runner. Closing this page detaches the viewer; Stop ends the shell."
      >
        <Button variant="ghost-muted" disabled={c.state.busy} onClick={() => void c.perform(() => refresh())}>
          Refresh
        </Button>
      </SettingsPanelHeader>
      <SettingsSection title="Start a terminal">
        <FieldRow label="Runner">
          <select
            disabled={!!s.intent || !s.runners.length}
            value={s.intent?.runner ?? s.runner}
            onChange={(e) => set("runner", e.currentTarget.value)}
          >
            <Show when={!s.runners.length && !s.intent}>
              <option value="">No terminal runner available</option>
            </Show>
            <Show when={s.intent && !s.runners.some((row) => row.public_id === s.intent?.runner)}>
              <option value={s.intent!.runner} selected>
                {s.intent!.runner}
              </option>
            </Show>
            <For each={s.runners}>
              {(row) => (
                <option value={row.public_id} selected={row.public_id === (s.intent?.runner ?? s.runner)}>
                  {row.display_name || row.public_id}
                </option>
              )}
            </For>
          </select>
        </FieldRow>
        <div class="nexus-actions">
          <Button
            icon="plus"
            disabled={c.state.busy || (!s.intent && !s.runners.length)}
            onClick={() => void c.perform(create)}
          >
            {s.intent ? "Retry terminal creation" : "New terminal"}
          </Button>
        </div>
      </SettingsSection>
      <SettingsSection title="Terminal sessions" variant="catalog">
        <For
          each={s.rows}
          fallback={
            <p class="nexus-settings-list-empty">{c.state.busy ? "Loading terminals…" : "No terminal sessions."}</p>
          }
        >
          {(row) => (
            <SettingsRow
              icon={<Icon name="terminal" />}
              title={row.created ? new Date(row.created).toLocaleString() : row.run}
              description={<Badge variant="subtle">{row.status}</Badge>}
            >
              <Button variant="ghost-muted" onClick={() => attach({ run: row.run, task: row.task })}>
                Attach
              </Button>
            </SettingsRow>
          )}
        </For>
        <Show when={s.next}>
          <Button onClick={() => void c.perform(() => refresh(s.next!))}>Load older terminals</Button>
        </Show>
      </SettingsSection>
      <Show when={s.target} keyed>
        {(target) => <TerminalSession client={c} target={target} />}
      </Show>
    </section>
  )
}

export function TerminalSession(props: { client: ManagementClient; target: Target }) {
  const [s, set] = createStore({
    detail: null as TerminalDetail | null,
    status: "Connecting",
    program: null as ProgramStatus | null,
    error: "",
    gap: "",
    control: false,
    stopped: false,
  })
  const abort = new AbortController()
  const scope = props.client.scope()

  const call = <T,>(action: string, input = {}) =>
    request<T>("/terminals", scope, { ...props.target, action, ...input }, abort.signal)

  let element!: HTMLDivElement
  let panel!: HTMLDivElement
  let screen: Terminal | undefined
  let program: ReturnType<typeof terminalProgramStatus> | undefined
  let connection: ReturnType<typeof terminalConnection> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let observer: ResizeObserver | undefined

  const send = (text: string) => {
    if (s.stopped) return
    const control = s.control
    set("control", false)

    const data =
      control && /^[a-z@[\\\]\^_?]$/i.test(text)
        ? text === "?"
          ? "\x7f"
          : String.fromCharCode(text.toUpperCase().charCodeAt(0) & 31)
        : text

    if (!connection?.send(data))
      set("error", "Input was not sent. Wait for the terminal to reconnect before typing again.")
  }

  const fit = () => {
    if (!screen || !connection) return
    const grid = element.querySelector(".xterm-screen")?.getBoundingClientRect()
    if (!grid?.width || !grid.height || !element.clientWidth) return

    const viewport = window.visualViewport
    const width = Math.min(element.clientWidth, viewport?.width ?? window.innerWidth)
    const chrome = element.getBoundingClientRect().top - panel.getBoundingClientRect().top
    const height = (viewport?.height ?? window.innerHeight) - chrome - 112
    const cols = Math.max(2, Math.min(500, Math.floor(width / (grid.width / screen.cols))))
    const rows = Math.max(8, Math.min(40, Math.floor(height / (grid.height / screen.rows))))

    if (cols === screen.cols && rows === screen.rows) return
    screen.resize(cols, rows)
    connection.resize(cols, rows)
  }

  const detach = () => {
    connection?.close()
    connection = undefined
    observer?.disconnect()
    observer = undefined
    screen?.dispose()
    screen = undefined
    program = undefined
    set({ program: null, control: false })
  }

  const poll = async () => {
    try {
      const detail = await call<TerminalDetail>("read")

      if (abort.signal.aborted || s.stopped) return
      set("detail", detail)

      if (terminalEnded(detail.task.status)) {
        program?.finish()
        connection?.close()
        set("status", detail.task.status)
        const error = detail.task.error
        set(
          "error",
          error && !["canceled", "cancelled", "stopped"].includes(detail.task.status)
            ? String(error.message || error.key || "")
            : "",
        )

        return
      }

      if (detail.writable === false) {
        detach()
        set("status", "Read-only terminal")
      }

      if (detail.writable !== false && ["running", "dispatched"].includes(detail.task.status) && !connection) {
        const { Terminal } = await import("@xterm/xterm")

        if (abort.signal.aborted || s.stopped) return
        screen = new Terminal({ cursorBlink: true, convertEol: false, fontSize: 13, rows: 24, cols: 80 })
        screen.open(element)
        program = terminalProgramStatus(screen.parser, {
          show: (status) => set("program", status),
          reply: (text) => {
            connection?.send(text)
          },
        })
        connection = terminalConnection({
          call,
          signal: abort.signal,
          iceServers: async () =>
            (await request<{ iceServers: RTCIceServer[] }>("/terminals/config", scope, undefined, abort.signal))
              .iceServers,
          status: (status) => {
            if (!s.stopped) set("status", status)
          },
          ended: () => program?.finish(),
          output: (bytes) => new Promise((resolve) => screen!.write(bytes, resolve)),
          gap: (bytes) => {
            screen!.reset()
            program?.reset()
            set("gap", `Screen refreshed. ${bytes} bytes of older output are no longer available.`)
          },
        })
        screen.onData(send)
        observer = new ResizeObserver(fit)
        observer.observe(element)
        fit()
      }
    } catch (error) {
      if (!abort.signal.aborted && !s.stopped) {
        if (error instanceof RequestError && [401, 403, 404].includes(error.status)) {
          detach()

          if (s.detail) set("detail", { ...s.detail, writable: false })
          set("status", "Terminal unavailable")
          set("error", error.message)

          return
        }

        set("error", error instanceof Error ? error.message : String(error))
      }
    }

    if (!abort.signal.aborted && !s.stopped) timer = setTimeout(() => void poll(), 1000)
  }

  const canStop = () =>
    !s.stopped &&
    !props.client.state.busy &&
    s.detail !== null &&
    s.detail.writable !== false &&
    !terminalEnded(s.detail.task.status)

  const stop = async () => {
    if (!canStop()) return
    await props.client.perform(async () => {
      await call("stop")
      if (abort.signal.aborted) return
      set({ stopped: true, status: "Stopped", error: "", control: false })
      clearTimeout(timer)
      program?.finish()
      connection?.close()
    })
  }

  onMount(() => {
    window.visualViewport?.addEventListener("resize", fit)
    window.addEventListener("resize", fit)
    void poll()
  })
  onCleanup(() => {
    window.visualViewport?.removeEventListener("resize", fit)
    window.removeEventListener("resize", fit)
    abort.abort()
    clearTimeout(timer)
    detach()
  })

  return (
    <div class="nexus-card" ref={panel}>
      <p role="status">
        {!s.stopped && s.detail?.writable !== false && s.detail?.task.status === "needs_approval"
          ? "Terminal requires approval"
          : s.status}
      </p>
      <Show when={s.program}>
        {(status) => (
          <p role="status" aria-label="Program status" style={{ "overflow-wrap": "anywhere" }}>
            {[
              status().app,
              status().title,
              status().state,
              status().kind,
              status().progress === undefined ? undefined : `${status().progress}%`,
              status().msg,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </Show>
      <Show when={s.error}>
        <p role="alert" class="nexus-error">
          {s.error}
        </p>
      </Show>
      <Show when={s.gap}>
        <p>{s.gap}</p>
      </Show>
      <div class="nexus-actions">
        <Show when={!s.stopped && s.detail?.task.status === "needs_approval"}>
          <Button
            disabled={props.client.state.busy || s.detail?.writable === false}
            onClick={() => void props.client.perform(() => call("approve"))}
          >
            Approve terminal
          </Button>
        </Show>
        <Button disabled={!canStop()} onClick={() => void stop()}>
          Stop terminal
        </Button>
      </div>
      <div class="nexus-terminal-keys" role="group" aria-label="Terminal keys">
        <Button
          size="small"
          aria-pressed={s.control}
          disabled={s.status !== "Connected"}
          onPointerDown={(event: PointerEvent) => event.preventDefault()}
          onClick={() => {
            set("control", !s.control)
            screen?.focus()
          }}
        >
          Ctrl
        </Button>
        <For
          each={[
            ["Escape", "Esc", "\x1b"],
            ["Tab", "Tab", "\t"],
            ["Left arrow", "←", "\x1b[D"],
            ["Down arrow", "↓", "\x1b[B"],
            ["Up arrow", "↑", "\x1b[A"],
            ["Right arrow", "→", "\x1b[C"],
          ]}
        >
          {([label, key, data]) => (
            <Button
              size="small"
              aria-label={label}
              disabled={s.status !== "Connected"}
              onPointerDown={(event: PointerEvent) => event.preventDefault()}
              onClick={() => {
                send(data)
                screen?.focus()
              }}
            >
              {key}
            </Button>
          )}
        </For>
      </div>
      <div ref={element} class="nexus-terminal-screen" aria-label="Terminal screen" />
    </div>
  )
}
