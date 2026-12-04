import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Popover } from "@opencode/ui/popover"
import { createEffect, createMemo, on, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { currentDirectory, currentLocalAgent, isCurrentDirectory, state } from "@/runtime/server/session-store-compact"
import { sessionEvents } from "@/runtime/server/sync-session-compact"
import { createDirectorySdk } from "@/runtime/server/directory-client-compact"
import { createHomeSessionsController } from "./controller"
import { createHomeSessionIndex } from "./queries"
import { createHomeSessionSearchController } from "./search"
import { openRecentSession } from "./switcher-compact"
import { SessionOptions } from "@/session/header/session-options"
import { useSessionCommands } from "@/session/commands/use-session-commands"
import { createSessionImport } from "./import-session"
import { HomeSessionsView } from "./view"

// The compact Home region is hosted in the session header instead of a route.
export function HomeSessionsRegion() {
  let trigger!: HTMLButtonElement
  let fileInput!: HTMLInputElement
  const language = useLanguage()
  const { actions } = useSessionCommands()
  const [local, setLocal] = createStore({ open: false })
  const directory = createMemo(currentDirectory)
  const sessionID = createMemo(() => state.session?.id ?? "")
  const source = createMemo(() => {
    const server = state.server
    const path = directory()
    if (!server || !path) return
    const client = createDirectorySdk(server, path).client
    return { directory: path, sessionID: sessionID(), list: client.session.list, get: client.session.get }
  })
  const data = createHomeSessionIndex({ source })
  const sessions = createHomeSessionsController({
    data,
    switching: () => !!state.recentSessionSwitchingID,
    open: (session) => void openRecentSession(session),
  })
  const search = createHomeSessionSearchController(sessions, () => setOpen(false))
  const importer = createSessionImport(() => {
    if (local.open) void data.refresh(search.query.value())
  })
  const setOpen = (open: boolean) => {
    search.query.reset()
    setLocal("open", open)
    if (open) void data.refresh()
    else data.clear()
  }
  createEffect(on(source, () => setOpen(false), { defer: true }))
  createEffect(
    on(
      actions.saved,
      (saved) => {
        if (saved && local.open) void data.refresh(search.query.value())
      },
      { defer: true },
    ),
  )
  createEffect(() => {
    if (!local.open) return
    onCleanup(
      sessionEvents.listen((event) => {
        if (event.type !== "session.renamed" && event.type !== "session.deleted") return
        if (!event.location?.directory || isCurrentDirectory(event.location.directory))
          void data.refresh(search.query.value())
      }),
    )
  })
  onCleanup(data.clear)

  return (
    <Popover
      open={local.open}
      onOpenChange={setOpen}
      placement="bottom-end"
      title={language.t("session.recent")}
      class="w-[320px] !max-w-[calc(100vw-28px)] [&_[data-slot=popover-body]]:!p-2"
      triggerAs="button"
      triggerProps={{
        ref: (element) => (trigger = element),
        type: "button",
        "aria-label": language.t("session.recent"),
        title: language.t("session.recent"),
        disabled: !source(),
        class:
          "inline-flex h-[30px] min-w-[30px] items-center justify-center rounded-full border border-v2-border-border-base bg-v2-background-bg-layer-01 px-2 text-xs font-[650] text-v2-text-text-muted hover:border-v2-border-border-strong hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base disabled:opacity-55 data-[expanded]:border-v2-border-border-strong data-[expanded]:bg-v2-overlay-simple-overlay-hover [&_[data-component=icon]]:h-3.5 [&_[data-component=icon]]:w-3.5",
      }}
      trigger={<Icon name="bullet-list" />}
    >
      <Show when={local.open}>
        <HomeSessionsView
          sessions={sessions}
          search={search}
          fallbackTitle={currentLocalAgent()}
          row={(session, option) => (
            <SessionOptions
              session={session}
              disabled={sessions.session.switching()}
              onSelect={() => {
                setOpen(false)
                trigger.focus({ preventScroll: true })
              }}
            >
              {option}
            </SessionOptions>
          )}
        />
        <input hidden ref={fileInput} type="file" accept=".json,application/json" />
        <Button
          type="button"
          size="small"
          variant="ghost"
          class="mt-2 w-full"
          disabled={importer.busy() || sessions.session.switching()}
          onClick={() => importer.choose(fileInput)}
        >
          {language.t(importer.busy() ? "session.import.pending" : "command.session.import")}
        </Button>
      </Show>
    </Popover>
  )
}
