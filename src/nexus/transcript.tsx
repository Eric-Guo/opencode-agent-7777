import { For, Show, createMemo } from "solid-js"
import { Markdown } from "@opencode/session-ui/markdown"
import { Button } from "@opencode/ui/button"
import { MarkdownProvider, useMarkdown, type ReadMarkdownImage } from "@opencode/session-ui/context/markdown"
import { artifactMime } from "@opencode/util/artifact"
import type { SessionDocument } from "@opencode/session-ui/document"
import { useLanguage } from "../runtime/i18n/language"
import { useSettings } from "../settings/model"
import { conversationReferences, referenceAtPointer } from "../shell/routes/session-reference-lookup"
import { TranscriptButton } from "../shell/routes/session-transcript"
import { CompactMessageTimeline } from "../session/timeline/message-timeline-compact"
import type { ComposerCardTarget } from "../composer/types"
import { TimelineQuote } from "../session/timeline/quote"
import { RoundHistory } from "./activity"
import { chatPath, Disclosure } from "./detail-read"
import { AnswerFiles, AnswerReview } from "./output-files"
import type { ChatController } from "./controller"
import type { createQueueEdit } from "../session/composer/queue-edit"

export function ChatTranscript(p: {
  chat: ChatController
  document: SessionDocument
  ancestors?: readonly string[]
  cardTarget?: ComposerCardTarget
  queueEdit?: Pick<ReturnType<typeof createQueueEdit>, "start" | "edit" | "saving">
  onPointerGesture?: (target?: EventTarget | null) => void
}) {
  let root!: HTMLDivElement
  const c = p.chat,
    lang = useLanguage()
  const settings = useSettings()
  const detail = settings.general.timelineDetail
  const showTools = createMemo(() => {
    const value = detail()
    return !value || [value.shell, value.edit, value.tools, value.subagents].some((item) => item.placement !== "hidden")
  })
  const markdown = useMarkdown()
  // Keep the shared timeline renderer, with a local output shelf for each durable answer.
  // Use the bounded document as the source so pending messages cannot push us past nine.
  const groups = createMemo(() => {
    const map = new Map<string, SessionDocument["messages"]>()
    for (const m of p.document.messages) {
      const key = m.type === "user" && m.id.endsWith("-prompt") ? m.id.slice(0, -7) : m.id
      const group = map.get(key) ?? []
      group.push(m)
      map.set(key, group)
    }
    return map
  })
  return (
    <div ref={root} class="mx-auto w-full max-w-[1000px] self-start">
      <For each={[...groups().keys()]}>
        {(id) => {
          const messages = () => groups().get(id) ?? []
          const turn = createMemo(() => c.s.snapshot.turns.find((t) => t.id === id))
          const failed = () => ["failed", "timed_out"].includes(turn()?.status ?? "")
          const notice = createMemo(() => {
            const item = turn()
            if (!item?.kind && !item?.receipt) return
            const value = detail()
            if (!value) return
            if (failed() || (item.kind === "summary" && item.status !== "completed")) return "separate"
            return item.children?.length && item.kind !== "summary"
              ? value.subagents.placement
              : value.notices.placement
          })
          const children = createMemo(() =>
            detail()?.subagents.placement === "hidden"
              ? []
              : (turn()?.children?.filter((child) => !p.ancestors?.includes(child)) ?? []),
          )
          const transcripts = () => (
            <For each={children()}>
              {(child) => (
                <TranscriptButton chat={c} id={child} child ancestors={p.ancestors}>
                  {lang.t("session.child.view", { name: child })}
                </TranscriptButton>
              )}
            </For>
          )
          const readImage = createMemo<ReadMarkdownImage | undefined>(() => {
            const scope = c.s.connection?.scope
            const variant = turn()?.variant
            if (!scope || !c.s.id || !variant || turn()?.status !== "completed" || !turn()?.files || turn()?.kind)
              return
            const base = chatPath(c, "bytes", { turn: id, variant })
            return async (path, signal) => {
              const type = artifactMime(path)
              if (!type?.startsWith("image/")) return
              const response = await fetch("/api/7777" + base + "&" + new URLSearchParams({ image: path }), {
                headers: { "x-7777-scope": encodeURIComponent(scope) },
                signal,
              })
              if (response.status === 404 || response.status === 409) return
              if (!response.ok) throw new Error(response.statusText)
              const blob = await response.blob()
              if (blob.size <= 10 * 1024 * 1024) return blob.slice(0, blob.size, type)
            }
          })
          const references = createMemo(() => {
            if (turn()?.kind && notice() === "hidden") return []
            const ids = new Set<string>()
            for (const message of messages()) {
              if (message.type !== "user" && message.type !== "assistant") continue
              const text =
                message.type === "user"
                  ? message.text
                  : message.content
                      .filter((part) => part.type === "text")
                      .map((part) => part.text)
                      .join("\n")
              for (const id of conversationReferences(text))
                if (id !== c.s.id && !p.ancestors?.includes(id)) ids.add(id)
            }
            return [...ids]
          })
          const pending = () => c.s.snapshot.pending.find((i) => i.id === id && i.delivery)
          const queue = () => (pending()?.editable && c.writable() ? p.queueEdit : undefined)
          const active = () =>
            c.s.snapshot.detail?.active === id || turn()?.status === "running" || turn()?.status === "pending"
          return (
            <article
              class="chat-turn"
              classList={{ "[&_[data-slot=user-message-text]]:cursor-pointer": !!queue() }}
              onContextMenu={(event) => {
                if (event.defaultPrevented || !markdown?.sessionMenu) return
                const sessionID = referenceAtPointer(event)
                if (!sessionID) return
                event.preventDefault()
                markdown.sessionMenu({ sessionID, x: event.clientX, y: event.clientY })
              }}
              onKeyDown={(event) => {
                if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return
                const button = event.target.closest<HTMLButtonElement>("button[data-session-reference]")
                const sessionID = button?.dataset.sessionId
                if (event.defaultPrevented || !sessionID || !markdown?.sessionMenu) return
                event.preventDefault()
                const bounds = button.getBoundingClientRect()
                markdown.sessionMenu({ sessionID, x: bounds.left, y: bounds.bottom })
              }}
              onClick={(event) => {
                const target = event.target
                if (target.closest("button, a") || !target.closest('[data-slot="user-message-text"]')) return
                if (window.getSelection()?.isCollapsed) queue()?.start(id)
              }}
            >
              <Show when={notice() !== "hidden" && turn()?.receipt}>
                {(receipt) => (
                  <Disclosure title={lang.t("chat.background")} defaultOpen={notice() === "separate"}>
                    <Markdown text={receipt()} />
                  </Disclosure>
                )}
              </Show>
              <Show
                when={turn()?.kind}
                fallback={
                  <MarkdownProvider readImage={readImage()} openLocalFile={markdown?.openLocalFile}>
                    <CompactMessageTimeline
                      document={{
                        sessionID: p.document.sessionID,
                        messages: messages(),
                        diffs: [],
                        status: active() ? { type: "busy" } : { type: "idle" },
                      }}
                      timelineDetail={detail()}
                      showReasoningSummaries={settings.general.showReasoningSummaries()}
                      onPointerGesture={p.onPointerGesture}
                    />
                  </MarkdownProvider>
                }
              >
                {(kind) => (
                  <Show when={notice() !== "hidden"}>
                    <Disclosure
                      title={
                        kind() === "summary" && failed() ? lang.t("session.compact.failed") : lang.t(`chat.${kind()}`)
                      }
                      defaultOpen={notice() === "separate"}
                    >
                      <Markdown text={turn()?.text || ""} />
                    </Disclosure>
                  </Show>
                )}
              </Show>
              <For each={references()}>
                {(id) => (
                  <Show when={markdown?.sessionTitle?.(id)}>
                    {(title) => (
                      <Button
                        data-session-reference={"@session:" + id}
                        data-session-id={id}
                        title={id}
                        onClick={() => markdown?.openSession?.(id)}
                      >
                        @{title()}
                      </Button>
                    )}
                  </Show>
                )}
              </For>
              <Show when={children().length && detail()?.subagents.placement === "grouped"} fallback={transcripts()}>
                <Disclosure title={lang.t("chat.children")}>{transcripts()}</Disclosure>
              </Show>
              <Show when={pending()}>
                {(input) => (
                  <small>
                    {lang.t(
                      input().delivery === "queue"
                        ? "chat.queue"
                        : input().delivery === "steer_now"
                          ? "chat.steer_now"
                          : "chat.steer",
                    )}
                    {input().state === "held" || input().state === "blocked" ? " · " + lang.t("chat.waiting") : ""}
                    <Show when={queue()}>
                      {(queue) => (
                        <Button
                          type="button"
                          size="small"
                          variant="ghost-muted"
                          aria-label={lang.t("session.queue.edit", { prompt: input().text })}
                          aria-pressed={queue().edit()?.id === id}
                          disabled={c.s.sending || queue().saving()}
                          onClick={() => queue().start(id)}
                        >
                          {lang.t("session.queue.editAction")}
                        </Button>
                      )}
                    </Show>
                  </small>
                )}
              </Show>
              <Show when={(!turn()?.kind || turn()?.files || turn()?.pruned) && turn()?.variant} keyed>
                {(variant) => {
                  const query = { turn: id, variant }
                  return (
                    <div class="chat-output">
                      <Show when={!active() && !turn()?.text && !turn()?.kind}>
                        <small>{lang.t("chat.emptyReply", { status: turn()?.status || "" })}</small>
                      </Show>
                      <Show when={turn()?.pruned}>
                        <small>{lang.t("chat.pruned")}</small>
                      </Show>
                      <Show when={turn()?.files}>
                        <AnswerFiles chat={c} query={query} />
                      </Show>
                      <Show when={turn()?.review && !turn()?.pruned}>
                        <AnswerReview
                          chat={c}
                          query={query}
                          cardTarget={p.cardTarget}
                          valid={() => turn()?.variant === variant}
                          inline={turn()?.status === "completed" && settings.general.showTurnDiffs()}
                        />
                      </Show>
                      <Show when={turn()?.run && !turn()?.pruned && !turn()?.kind && (showTools() || failed())}>
                        <Disclosure title={lang.t("chat.rounds")}>
                          <RoundHistory chat={c} run={turn()!.run!} />
                        </Disclosure>
                      </Show>
                    </div>
                  )
                }}
              </Show>
            </article>
          )
        }}
      </For>
      <Show when={p.cardTarget} keyed>
        {(target) => <TimelineQuote root={root} messages={p.document.messages} target={target} />}
      </Show>
    </div>
  )
}
