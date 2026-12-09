import { For, Show, createMemo, lazy, onCleanup, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import { FileMedia, type FileMediaOptions } from "@opencode/session-ui/file-media"
import { bytesToBase64 } from "@opencode/util/base64"
import { Markdown } from "@opencode/session-ui/markdown"
import { useLanguage } from "../runtime/i18n/language"
import { request, type ChatController } from "./controller"
import { reviewCommentCard } from "../review/comment"
import type { ComposerCardTarget } from "../composer/types"
import type { OutputFile, Review } from "./inspection"
import { chatPath, DetailRead, Disclosure } from "./detail-read"

const RecordedReview = lazy(() =>
  import("@opencode/session-ui/session-review").then((m) => ({ default: m.SessionReview })),
)
const images: Record<string, string> = {
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  gif: "gif",
  webp: "webp",
  avif: "avif",
  svg: "svg+xml",
  ico: "x-icon",
}

export function FileRow(p: { chat: ChatController; query: Record<string, string>; file: OutputFile }) {
  const scope = createMemo(() => p.chat.s.connection?.scope)
  const path = createMemo(() => chatPath(p.chat, "bytes", { ...p.query, file: p.file.id }))
  const name = createMemo(() => p.file.name)
  const owner = createMemo(() => {
    const current = scope()
    if (current) return { scope: current, path: path(), name: name() }
  })
  return (
    <Show when={owner()} keyed>
      {(file) => <OwnedFileRow {...file} />}
    </Show>
  )
}

function OwnedFileRow(p: { scope: string; path: string; name: string }) {
  const lang = useLanguage()
  const [s, set] = createStore({
    busy: false,
    error: "",
    preview: undefined as { blob: Blob; media?: FileMediaOptions["current"]; markdown?: string } | undefined,
  })
  const abort = new AbortController()
  const ext = p.name.split(".").at(-1)?.toLowerCase() ?? ""
  const image = images[ext]

  onCleanup(() => abort.abort())

  function save(blob: Blob) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = p.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function open(download: boolean) {
    if (s.busy) return
    if (download && s.preview) {
      save(s.preview.blob)
      return
    }
    set({ busy: true, error: "" })
    try {
      const res = await fetch("/api/7777" + p.path, {
        headers: { "x-7777-scope": encodeURIComponent(p.scope) },
        signal: abort.signal,
      })
      if (!res.ok) throw new Error((await res.json()).error)
      const blob = await res.blob()
      if (abort.signal.aborted) return
      if (download) {
        save(blob)
        return
      }
      if (blob.size > 10 * 1024 * 1024) throw new Error(lang.t("chat.previewTooLarge"))
      if (image) {
        const bytes = await blob.arrayBuffer()
        if (!abort.signal.aborted)
          set("preview", {
            blob,
            media: {
              content: bytesToBase64(new Uint8Array(bytes)),
              encoding: "base64",
              mimeType: "image/" + image,
            },
          })
      } else {
        const markdown = await blob.text()
        if (!abort.signal.aborted) set("preview", { blob, markdown })
      }
    } catch (e) {
      if (!abort.signal.aborted) set("error", e instanceof Error ? e.message : lang.t("chat.attachError"))
    } finally {
      if (!abort.signal.aborted) set("busy", false)
    }
  }
  return (
    <div class="chat-file">
      <div class="chat-row">
        <strong>{p.name}</strong>
        <Show when={image || ["md", "markdown"].includes(ext)}>
          <Button
            aria-label={lang.t(s.preview ? "chat.closeFilePreview" : "chat.previewFile", { name: p.name })}
            disabled={s.busy}
            onClick={() => (s.preview ? set("preview", undefined) : void open(false))}
          >
            {lang.t(s.preview ? "chat.closePreview" : "chat.preview")}
          </Button>
        </Show>
        <Button aria-label={lang.t("chat.downloadFile", { name: p.name })} disabled={s.busy} onClick={() => void open(true)}>
          {lang.t("chat.download")}
        </Button>
      </div>
      <Show when={s.error}>
        <p role="alert">{s.error}</p>
      </Show>
      <Show when={s.preview?.media !== undefined}>
        <FileMedia media={{ path: p.name, current: s.preview?.media }} fallback={() => null} />
      </Show>
      <Show when={s.preview?.markdown !== undefined}>
        <Markdown text={s.preview!.markdown!} />
      </Show>
    </div>
  )
}

export function AnswerFiles(p: { chat: ChatController; query: Record<string, string> }) {
  return (
    <DetailRead<OutputFile[]> chat={p.chat} path={chatPath(p.chat, "files", p.query)}>
      {(files) => <For each={files()}>{(f) => <FileRow chat={p.chat} query={p.query} file={f} />}</For>}
    </DetailRead>
  )
}

export function AnswerReview(p: {
  chat: ChatController
  query: Record<string, string>
  cardTarget?: ComposerCardTarget
  valid: Accessor<boolean>
  history?: boolean
  inline: boolean
}) {
  const lang = useLanguage()
  const [s, set] = createStore({ notice: "", restoring: false })
  const receipts = new Map<string, string>()
  const changes = () => (
    <DetailRead<Review[]>
      chat={p.chat}
      path={chatPath(p.chat, "review", p.query)}
      timeout={{ ms: p.inline && !p.history ? 15_000 : 30_000, message: lang.t("review.timeout") }}
    >
      {(reviews) => (
        <For each={reviews()} fallback={(!p.inline || p.history) && <p>{lang.t("review.empty")}</p>}>
          {(r) => (
            <section>
              <p>
                {lang.t(r.source === "checkpoint" ? "chat.checkpointReview" : "chat.scopedReview", {
                  runner: r.runner,
                  root: r.root,
                })}
              </p>
              <For each={!p.history && p.chat.writable() ? r.restoreTasks : []}>
                {(task) => (
                  <Button
                    type="button"
                    disabled={s.restoring || !p.valid()}
                    onClick={async () => {
                      if (!p.valid() || !p.chat.writable()) return
                      set({ restoring: true, notice: "" })
                      const key = JSON.stringify([r.run, task])
                      const receipt = receipts.get(key) ?? crypto.randomUUID()
                      receipts.set(key, receipt)
                      try {
                        await request(chatPath(p.chat, "restore-files", p.query), p.chat.s.connection?.scope, {
                          task,
                          receipt,
                        })
                        receipts.delete(key)
                        set("notice", lang.t("chat.filesRestored"))
                      } catch (error) {
                        set("notice", error instanceof Error ? error.message : String(error))
                      } finally {
                        set("restoring", false)
                      }
                    }}
                  >
                    {lang.t("chat.restoreFiles")}
                    {r.restoreTasks.length > 1 && " · " + task}
                  </Button>
                )}
              </For>
              <Show when={r.truncated}>{lang.t("chat.limit")}</Show>
              <For each={r.files.filter((f) => f.state !== "text")}>
                {(f) => <p>{lang.t("chat.nonText", { path: f.path, state: f.state })}</p>}
              </For>
              <RecordedReview
                title={lang.t("settings.timeline.row.turnDiffs.title")}
                diffStyle="unified"
                diffs={r.files
                  .filter((f) => f.state === "text")
                  .map((f) => ({
                    file: f.path,
                    patch: f.patch,
                    status: f.status,
                    additions: f.additions ?? 0,
                    deletions: f.deletions ?? 0,
                  }))}
                onLineComment={
                  p.cardTarget
                    ? (comment) => {
                        const target = p.cardTarget
                        if (!p.valid() || !target) return
                        const file = r.files.find((f) => f.state === "text" && f.path === comment.file)
                        if (!file) return
                        const card = reviewCommentCard(comment, { file: file.path, patch: file.patch })
                        const { runner, root, base, run } = r
                        const { turn, variant } = p.query
                        if (target.add({ ...card, nexus: { runner, root, base, run, turn, variant } })) {
                          set("notice", lang.t("chat.added"))
                          target.focus()
                        }
                      }
                    : undefined
                }
              />
            </section>
          )}
        </For>
      )}
    </DetailRead>
  )
  return (
    <>
      <Show when={p.inline} fallback={<Disclosure title={lang.t("chat.review")}>{changes()}</Disclosure>}>
        {changes()}
      </Show>
      <Show when={s.notice}>
        <span role="status">{s.notice}</span>
      </Show>
    </>
  )
}
