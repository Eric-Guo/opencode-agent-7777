import { createStore, reconcile } from "solid-js/store"
import { Schema } from "effect"
import { storageGet, storageRemove, storageSet } from "../runtime/persistence/storage"
import type { TurnPage } from "@cybros/agent"
import { readCards, textWithCards } from "../composer/comment-note"
import { createComposerHistory } from "../composer/history/store"
import { draftFromPrompt, nexusPromptText, promptFromQueuedText } from "../composer/prompt"
import { clonePrompt } from "../composer/prompt-parts"
import { createPromptState } from "../composer/state"
import type { ComposerHistory } from "../composer/types"
import { SessionPart, type PromptCard } from "../composer/schema"
import { uuid } from "@opencode/util/uuid"
import { readFollowUpBehavior } from "../runtime/persistence/settings-storage-compact"
import { bounded } from "../runtime/server/operation"
import {
  updateLive,
  projectTurn,
  type Choices,
  type ConversationAction,
  type ConversationTarget,
  type ModeValues,
  type ConversationModes,
  type Approval,
  type Delivery,
  type Connection,
  type Frame,
  type Resolution,
  type Snapshot,
} from "./chat"
import { publishConversationMetadata } from "./conversation-metadata"
import { olderTurnCursor } from "./session-history"

const root = "/api/7777"
const DEFAULT_APPROVALS: readonly Approval[] = ["ask", "rules"]
const Refusal = Schema.fromJsonString(
  Schema.Struct({
    error: Schema.optional(Schema.Union([Schema.String, Schema.Struct({ message: Schema.optional(Schema.String) })])),
  }),
)

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export async function request<T>(
  path: string,
  scope?: string,
  body?: unknown,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<T> {
  async function send(signal?: AbortSignal) {
    const res = await fetch(root + path, {
      signal,
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(scope ? { "x-7777-scope": encodeURIComponent(scope) } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

    if (!res.ok) {
      const text = await res.text()
      const refusal = Schema.decodeUnknownOption(Refusal)(text)
      const error = refusal._tag === "Some" ? refusal.value.error : undefined
      const message = typeof error === "string" ? error : error?.message
      const plain = res.headers.get("content-type")?.startsWith("text/plain") ? text : ""

      throw new RequestError(res.status, message || plain || res.statusText || `HTTP ${res.status}`)
    }

    return (await res.json()) as T
  }

  if (body !== undefined) return send(signal)
  const data = await bounded(send, { signal, timeoutMs })
  signal?.throwIfAborted()
  return data
}

type Attempt = {
  text: string
  model: string | null
  clearModel?: true
  delivery?: Delivery
  approval?: Approval
  target?: string
  runner: string | null
  createKey: string
  createStartedAt?: number
  inputKey: string
  initialModes?: ModeValues
  initializingModes?: boolean
  ticket?: string
}
type Saved = {
  id: string
  text: string
  references?: SessionPart[]
  cards?: PromptCard[]
  attempt?: Attempt
  draftModes?: Partial<ModeValues>
  model?: string
  modelEdited?: boolean
  runner?: string | null
  runnerEdited?: boolean
  approval?: Approval
}
const readReferences = Schema.decodeUnknownOption(Schema.mutable(Schema.Array(SessionPart)))
export type ChatController = ReturnType<typeof createChatController>
const empty = (): Snapshot => ({ turns: [], pending: [], busy: false, problem: null, decisions: [] })
export function createChatController(
  api = request,
  openEvents = (url: string) => new EventSource(url),
  storage: Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">> = {
    getItem: storageGet,
    setItem: storageSet,
    removeItem: storageRemove,
  },
) {
  const draft = createPromptState()
  let syncedPrompt = draft.store[0].prompt
  const [s, set] = createStore({
    connection: undefined as Connection | undefined,
    choices: undefined as Choices | undefined,
    loadingChoices: false,
    draftModes: {} as Partial<ModeValues>,
    savedModes: undefined as ConversationModes | null | undefined,
    model: "",
    runner: null as string | null,
    approval: "ask" as Approval,
    revision: 0,
    hydrated: false,
    accessDenied: false,
    id: "",
    get draft() {
      return draft.current()
    },
    cards: [] as (PromptCard & { key: string })[],
    snapshot: empty(),
    live: {} as Record<string, string>,
    connected: false,
    connecting: true,
    sending: false,
    submitting: false,
    acceptedInput: "",
    prepared: false,
    loadingHistory: false,
    hasOlder: true,
    error: "",
    streamError: "",
  })
  let choicesReady: Promise<void> | undefined
  let modeRead = 0
  let choicesRead: AbortController | undefined
  let selectionReads = new AbortController()
  let historyReads = new AbortController()
  let transcript: { parent?: string } | undefined
  let modelEdited = false
  let runnerEdited = false
  let version = 0
  let source: EventSource | undefined
  let poll: ReturnType<typeof setInterval> | undefined
  let attempt: Attempt | undefined
  let streamReady: Promise<void> | undefined
  let invalidate: ReturnType<typeof setTimeout> | undefined
  let refreshJob: Promise<void> | undefined
  let turnRevision = 0
  let dirty = false
  let errorRevision = 0
  let refreshErrorRevision: number | undefined
  const fail = (err: unknown) => {
    errorRevision++
    set("error", err instanceof Error ? err.message : String(err))
  }
  const storageKey = () => "7777.nexus." + s.connection?.scope
  const availableApproval = (approval: Approval) => {
    const approvals = s.choices?.approvals.length ? s.choices.approvals : DEFAULT_APPROVALS
    return approvals.includes(approval) ? approval : (approvals[0] ?? "rules")
  }
  const messageText = () => textWithCards(nexusPromptText(draft.store[0].prompt), s.cards)
  const hasDraft = () => !!s.draft.trim() || s.cards.length > 0
  const persist = () => {
    if (!s.connection) return
    syncedPrompt = draft.store[0].prompt
    const { prompt, references } = draft.capture()
    const entry = {
      text: prompt,
      references,
      ...(s.cards.length > 0 && { cards: s.cards.map(({ key, ...card }) => card) }),
      attempt,
      model: s.model,
      modelEdited,
      runner: s.runner,
      runnerEdited,
      approval: s.approval,
      draftModes: !s.id ? s.draftModes : undefined,
    }
    storage.setItem(storageKey() + ".draft." + s.id, JSON.stringify(entry))
    storage.setItem(storageKey(), JSON.stringify({ id: s.id }))
  }
  function savedDraft(id: string, legacy: Partial<Saved> = {}): Partial<Saved> {
    try {
      return JSON.parse(storage.getItem(storageKey() + ".draft." + id) || "null") ?? legacy
    } catch {
      return legacy
    }
  }
  function restore(id: string, legacy: Partial<Saved> = {}) {
    const entry = savedDraft(id, legacy)
    const cards = readCards(entry.cards).map((card) => ({ ...card, key: uuid() }))
    const references = readReferences(entry.references)
    draft.restore({
      prompt: entry.text ?? "",
      attachments: [],
      references: references._tag === "Some" ? references.value : undefined,
    })
    syncedPrompt = draft.store[0].prompt
    attempt = entry.attempt
    modelEdited = entry.modelEdited ?? !!entry.model
    runnerEdited = entry.runnerEdited ?? (!!entry.runner && entry.runner !== s.connection?.runner)
    set("draftModes", reconcile(!id ? (entry.draftModes ?? {}) : {}))
    const approval = entry.approval ?? "ask"
    set({
      prepared: !!attempt && attempt.text === textWithCards(nexusPromptText(syncedPrompt), cards),
      cards,
      model: entry.model ?? "",
      runner: attempt ? attempt.runner : (entry.runner ?? null),
      approval: !attempt && s.choices ? availableApproval(approval) : approval,
    })
  }
  function configure(value: { model?: string; runner?: string | null; approval?: Approval }) {
    if (s.sending || s.prepared) return
    attempt = undefined
    if ("model" in value) modelEdited = true
    if ("runner" in value) runnerEdited = true
    set(value)
    persist()
  }
  const path = () => "/chats/" + encodeURIComponent(s.id)
  function retireHistory() {
    historyReads.abort()
    historyReads = new AbortController()
    refreshJob = undefined
    dirty = false
    set("loadingHistory", false)
  }
  function clearStream() {
    version++
    selectionReads.abort()
    selectionReads = new AbortController()
    clearInterval(poll)
    poll = undefined
    clearTimeout(invalidate)
    invalidate = undefined
    source?.close()
    source = undefined
    streamReady = undefined
    retireHistory()
  }
  async function readSnapshot(signal: AbortSignal) {
    const revision = turnRevision
    try {
      const target =
        path() +
        (transcript?.parent ? "?parent=" + encodeURIComponent(transcript.parent) : transcript ? "?view=transcript" : "")
      const data = await api<Snapshot>(target, s.connection!.scope, undefined, signal)
      if (signal.aborted || revision !== turnRevision) return
      if (s.snapshot.expanded && data.hasOlder !== false && data.turns.length) {
        data.turns = [...s.snapshot.turns.filter((turn) => turn.position < data.turns[0].position), ...data.turns]
        data.expanded = true
      } else set("hasOlder", data.hasOlder ?? true)
      if (!modelEdited && !attempt)
        set("model", data.turns.findLast((turn) => turn.responseModel)?.responseModel?.selected ?? "")
      set("snapshot", reconcile(data, { key: "id" }))
      if (refreshErrorRevision === errorRevision) set("error", "")
      set({ hydrated: true, accessDenied: false })
      set("revision", (n) => n + 1)
    } catch (err) {
      if (signal.aborted) return
      if (err instanceof RequestError && [401, 403, 404, 410].includes(err.status)) {
        set({ hydrated: false, accessDenied: true, connected: false })
        clearInterval(poll)
        poll = undefined
        source?.close()
        source = undefined
        retireHistory()
        if (transcript) selectionReads.abort()
      } else if (revision !== turnRevision) return

      fail(err)
      refreshErrorRevision = errorRevision
    }
  }
  function refresh() {
    if (!s.id || selectionReads.signal.aborted) return Promise.resolve()
    clearTimeout(invalidate)
    invalidate = undefined
    dirty = true
    if (refreshJob) return refreshJob
    const signal = historyReads.signal
    refreshJob = (async () => {
      try {
        do {
          dirty = false
          await readSnapshot(signal)
        } while (!signal.aborted && dirty)
      } finally {
        if (!signal.aborted) refreshJob = undefined
      }
    })()
    return refreshJob
  }
  function follow(id: string) {
    clearStream()
    const owner = version
    set({
      hasOlder: true,
      loadingHistory: false,
      savedModes: undefined,
      id,
      hydrated: !id,
      accessDenied: false,
      snapshot: empty(),
      connected: false,
      streamError: "",
      live: {},
    })
    if (!id) return
    const query = new URLSearchParams({ scope: s.connection!.scope })
    if (transcript?.parent) query.set("parent", transcript.parent)
    else if (transcript) query.set("view", "transcript")
    const events = openEvents(root + path() + "/stream?" + query)
    source = events
    streamReady = new Promise<void>((resolve) => {
      events.addEventListener("ready", () => {
        if (owner !== version) return
        set({ connected: true, streamError: "", live: {} })
        void refresh()
        resolve()
      })
    })
    events.addEventListener("frame", (event) => {
      if (owner !== version) return
      const frame: Frame = JSON.parse((event as MessageEvent).data)
      const live = { ...s.live }
      updateLive(live, frame)
      set("live", reconcile(live))
      if (frame.turn) {
        turnRevision++
        const index = s.snapshot.turns.findIndex(
          (t) => t.id === frame.turn!.id && t.variant === frame.variant_public_id,
        )
        if (index >= 0) set("snapshot", "turns", index, frame.turn)
        // A manual summary can fail before any snapshot has seen its running turn.
        else if (frame.turn.kind === "summary" && frame.turn.position > (s.snapshot.turns.at(-1)?.position ?? -1))
          set("snapshot", "turns", s.snapshot.turns.length, frame.turn)
        void refresh()
      }
    })
    events.addEventListener("refresh", (event) => {
      if (owner !== version) return
      if (event.data === JSON.stringify("turn_status")) turnRevision++
      // Nexus can delete the newest turn while a snapshot or an older page is in flight.
      if (event.data === JSON.stringify("turn_deleted")) retireHistory()
      if (invalidate !== undefined) return
      // Several lifecycle events can describe one materialization. Read the resulting state once.
      invalidate = setTimeout(() => {
        invalidate = undefined
        void refresh()
      }, 45)
    })
    events.onerror = () => {
      if (owner === version) {
        set({ connected: false, streamError: "Live connection interrupted. Reconnecting…" })
        void refresh()
      }
    }

    // Metadata edits and missed realtime events still recover from authoritative HTTP reads.
    poll = setInterval(() => void refresh(), 3000)
    return refresh()
  }

  function loadChoices(c: Connection, refresh = false) {
    choicesRead?.abort()
    const read = new AbortController()
    choicesRead = read
    const initializeRunner = !refresh || !s.choices
    if (!refresh) set("choices", undefined)
    set("loadingChoices", true)
    const loading = api<Choices>("/choices", c.scope, undefined, read.signal)
      .then((choices) => {
        if (read.signal.aborted || s.connection?.scope !== c.scope || !Array.isArray(choices.models)) return
        set("choices", choices)
        if (initializeRunner && !s.id && !attempt) {
          const selected = runnerEdited ? s.runner : choices.defaultRunner
          set("runner", choices.runners.find((r) => r.id === selected)?.id ?? null)
        }

        if (!attempt) set("approval", availableApproval(s.approval))
      })
      .catch((err) => {
        if (read.signal.aborted || s.connection?.scope !== c.scope) return
        if (s.choices) set("choices", "approvals", [])
        throw err
      })
      .finally(() => {
        if (choicesRead === read) set("loadingChoices", false)
      })
    // Management panels report their own refresh failures. A new chat waits for the latest choices read.
    choicesReady = loading.catch((err) => {
      if (!refresh) fail(err)
    })
    return loading
  }

  async function refreshMissingModels(signal: AbortSignal) {
    const scope = s.connection?.scope
    const read = choicesRead
    if (!scope || s.loadingChoices || s.choices?.models.length !== 0) return
    const choices = await api<Choices>("/choices", scope, undefined, signal)
    if (signal.aborted || choicesRead !== read || s.connection?.scope !== scope) return
    if (Array.isArray(choices.models) && choices.models.length) set("choices", "models", choices.models)
  }

  let savedHistory: ComposerHistory | undefined
  const history: ComposerHistory = {
    entries: (mode) => (writable() ? savedHistory?.entries(mode) ?? [] : []),
    hasEntries: (mode) => writable() && !!savedHistory?.hasEntries?.(mode),
    add: (prompt, mode, cards) => savedHistory?.add(prompt, mode, cards),
    capture: () => readCards(s.cards),
    restore(metadata) {
      if (!writable() || (s.sending && !s.submitting)) return
      set("cards", readCards(metadata).map((card) => ({ ...card, key: uuid() })))
      draftChanged()
    },
  }

  async function connect(workspace?: string, conversation?: string) {
    if (s.sending) return
    clearStream()
    choicesRead?.abort()
    const owner = version
    draft.reset()
    set({
      connecting: true,
      error: "",
      connected: false,
      streamError: "",
      connection: undefined,
      id: "",
      cards: [],
      snapshot: empty(),
      live: {},
    })
    try {
      const path = "/connection" + (workspace ? "?workspace=" + encodeURIComponent(workspace) : "")
      const c = await api<Connection>(path, undefined, undefined, selectionReads.signal)
      if (owner !== version) return
      savedHistory = createComposerHistory("7777.nexus." + c.scope + ".prompt-history", storage)
      set("connection", c)
      let saved: Partial<Saved> = {}
      try {
        saved = JSON.parse(storage.getItem(storageKey()) || "{}") ?? {}
      } catch {
        /* Empty draft after invalid local storage. */
      }
      set("choices", undefined)
      restore(conversation ?? saved.id ?? "", saved)
      loadChoices(c)
      follow(conversation ?? saved.id ?? "")
      set("connecting", false)
    } catch (err) {
      if (owner === version) fail(err)
    } finally {
      if (owner === version) set("connecting", false)
    }
  }
  function select(id: string) {
    if (s.sending) return
    persist()
    return openSelection(id)
  }
  function openSelection(id: string) {
    set("error", "")
    restore(id)

    if (!id && s.connection) loadChoices(s.connection)
    const ready = follow(id)
    persist()
    return ready
  }
  async function manageSession(
    target: ConversationTarget,
    action: ConversationAction,
    body: { title?: string; version?: number } = {},
  ) {
    if (s.connection?.scope !== target.scope || s.sending || (target.id === s.id && !manageable())) return false
    set("sending", true)
    try {
      await api(`/chats/${encodeURIComponent(target.id)}/${action}`, target.scope, body, AbortSignal.timeout(15_000))
      if (action === "rename" && body.title !== undefined)
        publishConversationMetadata({ ...target, type: "renamed", title: body.title.trim() || target.id })
      if (action === "archive" || action === "delete") publishConversationMetadata({ ...target, type: "unavailable" })
      if (action === "delete") storage.removeItem?.(`7777.nexus.${target.scope}.draft.${target.id}`)
      if (s.connection?.scope === target.scope && s.id === target.id) {
        if (action === "delete") openSelection("")
        else await refresh()
      }
      return true
    } finally {
      set("sending", false)
    }
  }
  function draftChanged() {
    if (!s.sending && s.prepared) {
      attempt = undefined
      if (s.choices) set("approval", availableApproval(s.approval))
    }
    set("prepared", !!attempt && attempt.text === messageText())
    persist()
  }
  function edit(text: string) {
    if ((s.sending && !s.submitting) || s.draft === text) return
    draft.set(text)
    draftChanged()
  }
  function hasParkedDraft(id: string) {
    const entry = savedDraft(id)
    return !!(entry.text || entry.cards?.length || entry.attempt)
  }
  // Nexus stores the rendered text. Recover structured mentions and cards only from an exact local match.
  function restorePrompt(text: string) {
    const match = text
      ? savedHistory?.entries("normal").find((entry) =>
          textWithCards(nexusPromptText(entry.prompt), readCards(entry.metadata)) === text,
        )
      : undefined
    draft.restore(draftFromPrompt(match?.prompt ?? promptFromQueuedText(text)))
    set("cards", readCards(match?.metadata).map((card) => ({ ...card, key: uuid() })))
    draftChanged()
  }
  function addCard(card: PromptCard) {
    if (!writable() || (s.sending && !s.submitting)) return false
    set("cards", (cards) => [...cards, { ...card, key: uuid() }])
    draftChanged()
    return true
  }
  function updateCardComment(key: string, value: string) {
    if (!writable() || (s.sending && !s.submitting)) return
    const index = s.cards.findIndex((item) => item.key === key)
    const card = s.cards[index]
    const comment = value.trim() || undefined
    if (!card || (card.comment?.trim() || undefined) === comment) return
    if (card.type === "file" && !comment) return
    set("cards", index, "comment", comment)
    draftChanged()
  }
  function removeCard(key: string) {
    if (!writable() || (s.sending && !s.submitting)) return
    set("cards", (cards) => cards.filter((card) => card.key !== key))
    draftChanged()
  }

  const manageable = () =>
    !transcript &&
    !!s.connection &&
    !s.accessDenied &&
    (!s.id || s.hydrated) &&
    !s.snapshot.detail?.owned &&
    s.snapshot.detail?.writable !== false

  const writable = () => manageable() && !s.snapshot.detail?.archived

  const stoppable = () =>
    !transcript && !!s.connection && !s.accessDenied && !!s.id && s.hydrated && s.snapshot.detail?.writable !== false
  const modes = () => {
    const defaults = s.choices?.modes
    if (!defaults?.available) return null
    if (s.id) return s.savedModes?.available ? s.savedModes : null
    return { ...defaults, ...s.draftModes }
  }
  async function loadModes() {
    if (!s.id || !s.connection || !s.choices?.modes?.available) return
    const owner = version,
      read = ++modeRead
    set("savedModes", undefined)
    try {
      const modes = await api<ConversationModes | null>(
        path() + "/modes",
        s.connection.scope,
        undefined,
        selectionReads.signal,
      )
      if (owner === version && read === modeRead) set("savedModes", modes)
    } catch (err) {
      if (owner === version && read === modeRead) fail(err)
    }
  }
  async function changeMode(key: keyof ModeValues, value: boolean) {
    const current = modes()
    if (!current || !writable() || s.sending || s.prepared || (key === "code_mode" && !current.code_mode_available)) return
    attempt = undefined
    if (!s.id) {
      set("draftModes", key, value)
      persist()
      return
    }
    ++modeRead
    set({ sending: true, error: "" })
    try {
      const result = await api<ConversationModes>(path() + "/modes", s.connection!.scope, { [key]: value })
      ++modeRead
      set("savedModes", result)
    } catch (err) {
      fail(err)
      await loadModes()
    } finally {
      set("sending", false)
    }
  }
  const latestSteer = () =>
    s.snapshot.pending
      .filter((i) => i.state === "steering" && i.delivery === "steer")
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .at(-1)
  async function send(now = false, preference = readFollowUpBehavior()) {
    const c = s.connection

    if (!c || s.sending || s.accessDenied || (!writable() && !(s.prepared && !s.hydrated && s.id))) return
    if (!hasDraft()) {
      const pending = latestSteer()
      if (now && pending) await command("promote", { id: pending.id, version: pending.version })
      return
    }
    const submitted = draft.store[0].prompt
    const historyPrompt = clonePrompt(submitted)
    const historyCards = readCards(s.cards)
    // A receipt only consumes the version of each card that was sent.
    const submittedCards = new Map(s.cards.map((card) => [card.key, card.comment]))
    const text = messageText()
    if (attempt && attempt.text !== text) attempt = undefined
    const running = !!s.snapshot.detail?.active || (!s.snapshot.detail && s.snapshot.busy)
    const delivery = running || (now && latestSteer()) ? (now ? "steer_now" : preference) : "queue"
    set({ sending: true, submitting: true, error: "" })
    try {
      if (!attempt) {
        if (!s.id || !s.choices || s.loadingChoices) await choicesReady
        if (!s.id && !s.choices?.modes?.available)
          throw new Error("Cannot prepare a reply until OpenCode provides its input policy.")
        set("approval", availableApproval(s.approval))
      }
      const initial = !s.id ? modes() : null
      attempt ??= {
        text,
        model: modelEdited ? s.model || null : null,
        clearModel: modelEdited && !s.model ? true : undefined,
        runner: s.runner,
        approval: s.approval,
        delivery,
        target:
          delivery !== "queue"
            ? (s.snapshot.turns.find((t) => t.id === s.snapshot.detail?.active)?.run ?? undefined)
            : undefined,
        initialModes: initial
          ? {
              code_mode: initial.code_mode_available && initial.code_mode,
              subagent: initial.subagent,
            }
          : undefined,
        createKey: uuid(),
        createStartedAt: s.id ? undefined : Date.now(),
        inputKey: uuid(),
      }
      const submission = attempt
      set("prepared", messageText() === submission.text)
      persist()
      if (!s.id) {
        // Old drafts can have an uncertain create key with no record of its age.
        const started = submission.createStartedAt
        if (typeof started !== "number" || !Number.isFinite(started) || Date.now() - started >= 24 * 60 * 60 * 1000)
          throw new Error(
            "Creation is unconfirmed. Check recent conversations before editing this draft to start a new one.",
          )
        const created = await api<{ id: string }>("/chats", c.scope, {
          title: "",
          runner: submission.runner,
          key: submission.createKey,
        })
        if (c.scope !== s.connection?.scope) return
        follow(created.id)
        persist()
        storage.setItem(storageKey() + ".draft.", "{}")
      }
      if (!s.connected) {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([
            streamReady,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error("Live connection unavailable. Retry your message.")), 8000)
            }),
          ])
        } finally {
          clearTimeout(timer)
        }
        if (!s.connected) throw new Error("Live connection unavailable. Retry your message.")
      }
      const body = {
        key: submission.inputKey,
        text: submission.text,
        model: submission.model,
        clearModel: submission.clearModel,
        delivery: submission.delivery,
        approval: submission.approval,
        target: submission.target,
      }
      if (submission.initialModes && !submission.ticket) {
        // A lost PATCH response may already have saved the choices. Never repeat it over a later edit.
        if (submission.initializingModes) {
          const current = await api<ConversationModes | null>(path() + "/modes", c.scope)
          if (
            !current?.available ||
            current.code_mode !== submission.initialModes.code_mode ||
            current.subagent !== submission.initialModes.subagent
          )
            throw new Error(
              "Initial modes could not be confirmed. Edit the draft and check Run settings before sending.",
            )
        } else {
          submission.initializingModes = true
          persist()
          await api(path() + "/modes", c.scope, submission.initialModes)
        }
        delete submission.initialModes
        delete submission.initializingModes
        persist()
      }
      if (!submission.ticket) {
        const prepared = await api<{ ticket: string }>(path() + "/prepare", c.scope, body)
        submission.ticket = prepared.ticket
        persist()
      }
      await api(path() + "/inputs", c.scope, { ...body, ticket: submission.ticket })
      history.add(historyPrompt, "normal", historyCards)
      modelEdited = false
      attempt = undefined
      if (draft.store[0].prompt === submitted) draft.set("")
      set({
        acceptedInput: submission.inputKey,
        cards: s.cards.filter((card) => !submittedCards.has(card.key) || submittedCards.get(card.key) !== card.comment),
        prepared: false,
      })
      persist()
      await refresh()
    } catch (err) {
      fail(err)
    } finally {
      set({ sending: false, submitting: false })
    }
  }
  async function earlier(beforePrepend?: () => (() => void) | undefined) {
    if (!s.id || !s.connection || s.accessDenied || s.loadingHistory || !s.hasOlder) return
    const signal = historyReads.signal
    set("loadingHistory", true)
    try {
      const before = s.snapshot.turns[0]?.position ?? 2_147_483_647
      const page = await api<TurnPage>(
        path() + "/history?before=" + before,
        s.connection.scope,
        undefined,
        signal,
      )
      if (signal.aborted) return
      const turns = [
        ...new Map(
          [...page.items.map((turn) => projectTurn(turn)), ...s.snapshot.turns].map((turn) => [turn.id, turn]),
        ).values(),
      ].sort((a, b) => a.position - b.position)
      const restorePosition = beforePrepend?.()
      set("snapshot", reconcile({ ...s.snapshot, turns, expanded: true }))
      set("hasOlder", olderTurnCursor(page, before) !== undefined)
      restorePosition?.()
    } catch (error) {
      if (!signal.aborted) fail(error)
    } finally {
      if (!signal.aborted) set("loadingHistory", false)
    }
  }
  async function command(action: string, body: unknown, signal?: AbortSignal) {
    if (!s.connection || !s.id || s.sending || s.accessDenied) return
    set({ sending: true, error: "" })
    try {
      const result = await api<{ notice?: string }>(path() + "/" + action, s.connection.scope, body, signal)
      await refresh()
      if (result?.notice) set("error", result.notice)
      return true
    } catch (err) {
      fail(err)
      await refresh()
      return false
    } finally {
      set("sending", false)
    }
  }
  return {
    s,
    connect,
    draft: draft.store,
    onDraftChange() {
      // Moving the caret also notifies the editor. It must not invalidate a prepared retry.
      if (draft.store[0].prompt !== syncedPrompt) draftChanged()
    },
    history,
    selectionSignal: () => selectionReads.signal,
    observeTranscript(connection: Connection, id: string, parent?: string) {
      transcript = { parent }
      set("connection", connection)
      follow(id)
    },
    select,
    edit,
    hasParkedDraft,
    restorePrompt,
    hasDraft,
    addCard,
    updateCardComment,
    removeCard,
    send,
    configure,
    refreshChoices: () => s.connection && loadChoices(s.connection, true),
    refreshMissingModels,
    async schedulePreferences(id: string) {
      const current = id === s.id
      const draft = current ? s : savedDraft(id)
      const latest = (snapshot: Snapshot) => snapshot.turns.findLast((turn) => turn.responseModel)?.responseModel
      const currentModel = draft.model || (current && s.hydrated ? latest(s.snapshot)?.selected : undefined)
      if (currentModel && draft.approval) return { model: currentModel, approval: draft.approval }

      const snapshot = await api<Snapshot & { scheduleDefaults?: { model: string | null; approval: Approval } }>(
        "/chats/" + encodeURIComponent(id) + "?schedule=defaults",
        s.connection?.scope,
      )
      const response = latest(snapshot)
      return {
        model: currentModel || response?.selected || response?.actual || snapshot.scheduleDefaults?.model,
        approval: draft.approval ?? snapshot.scheduleDefaults?.approval,
      }
    },
    modes,
    changeMode,
    loadModes,
    writable,
    manageable,
    stoppable,
    latestSteer,
    manageSession,
    command,
    refresh,
    earlier,
    close() {
      clearStream()
      choicesRead?.abort()
    },
    stop: () => (stoppable() ? command("stop", {}) : Promise.resolve(false)),
    decide: (run: string, key: string, response: Resolution) => command("decisions", { run, key, response }),
  }
}
