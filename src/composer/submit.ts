import { abort } from "@opencode/util/abort"
import { clearStop, saveStop } from "./stop-recovery"
import { trackSubmission, unresolvedStop } from "@/runtime/rune/state"
import { origin } from "@/runtime/rune/operations"
import { translateSync } from "@/runtime/i18n/language"
import { bounded } from "@/runtime/server/operation"
import { refreshRecentSessions } from "@/home/sessions/directory-sync-recent-compact"
import { prompt } from "@/composer/persistence-singleton"
import { buildPromptRequest } from "@/composer/request"
import { createComposerSubmission } from "@/composer/submission-state"
import { currentDraft, idleStatus, setState, state } from "@/runtime/server/session-store-compact"
import { createSession } from "@/runtime/server/global-sync/session-load-current"
import { activateSession, restartSessionEventStream } from "@/runtime/server/sync-session-compact"
import { sameChoice } from "@/providers/models/selection-machine"
import { localModelSelection } from "@/providers/models/selection"
import { captureSessionOwnership } from "@/session/session-ownership"
import { readableError } from "@/shell/errors/readable"
import type { ComposerDelivery } from "./adapter"
import { composerHistory } from "./history/store"
import { createComposerSubmitState, transitionComposerSubmit, composerSubmitting } from "./machine"
import { createPromptAdmission } from "./retry"
import { clonePrompt } from "./prompt-parts"
import { createPromptModelSelection } from "./selection"

// A submission keeps its captured target across navigation. The weak entry gates
// duplicate sends for that activation; the driver owns only I/O resources.
type Submission = { stop: AbortController | undefined }
const submissions = new WeakMap<object, ReturnType<typeof createComposerSubmitState<Submission>>>()

// Keep the admitted identity through the gap between acknowledgement and the
// first history update. A replacement runtime never inherits a pending request.
const targets = new WeakMap<object, string>()
const stopping = new WeakMap<object, string>()

type SubmissionTarget = NonNullable<ReturnType<typeof captureSessionOwnership>>

async function postPrompt(
  target: SubmissionTarget,
  input: ReturnType<typeof createPromptAdmission>["input"],
  signal: AbortSignal,
) {
  const confirmed = Promise.withResolvers<void>()
  const http = new AbortController()
  const requestSignal = AbortSignal.any([signal, http.signal])
  const stop = target.runtime.events.listen(({ details: event }) => {
    if (
      event.type.startsWith("session.inbox.") &&
      "inboxID" in event.data &&
      event.data.sessionID === target.sessionID &&
      event.data.inboxID === input.id
    )
      confirmed.resolve()
  })
  signal.addEventListener("abort", stop, { once: true })
  try {
    return await Promise.race([
      target.client.session.prompt(input, { signal: requestSignal }),
      confirmed.promise.then(() => abort(http)),
    ])
  } finally {
    stop()
    signal.removeEventListener("abort", stop)
  }
}

export function submitPrompt(options?: { delivery?: ComposerDelivery; command?: string }) {
  let active = state.session ? captureSessionOwnership() : undefined
  const draft = currentDraft()
  const server = state.server
  const submission = createComposerSubmission({ target: prompt })
  const attachments = submission.prompt.attachments
  const command = options?.command
  const request = buildPromptRequest({ ...submission.prompt, command })
  const owner = active?.runtime ?? draft
  if (
    (!active && (!draft || !server)) ||
    !owner ||
    submissions.get(owner)?.status === "running" ||
    (!command && !request.text && attachments.length === 0)
  )
    return
  const historyPrompt = clonePrompt(prompt.store[0].prompt)
  const previousRevert = state.session?.revert
  const requested = options?.delivery ?? "steer"
  const selection = createPromptModelSelection()
  const selected = selection.current()
  const selectedModel = selected ? { providerID: selected.providerID, modelID: selected.modelID } : undefined
  const variant = selection.variant.current()
  const model = selectedModel ? { ...selectedModel, ...(variant ? { variant } : {}) } : undefined
  const optimisticBusy = state.sessionStatus.type === "idle"

  const saved = prompt.store[0].retry
  const pendingChoice = saved?.model && !selected ? localModelSelection.draft.current() : undefined
  const catalogUnavailable =
    state.modelStatus !== "ready" &&
    !selected &&
    !!saved?.model &&
    (!pendingChoice || sameChoice(pendingChoice, { model: saved.model, variant: saved.model.variant ?? null }))
  let admission: ReturnType<typeof createPromptAdmission> | undefined

  // Managed Stop belongs to this write even while a peer is running.
  // Standalone clients keep the current session interrupt for follow-ups.
  const stop = !command && (optimisticBusy || server?.url === origin) ? new AbortController() : undefined
  const snapshot = { prompt: submission.prompt, request, model, variant, delivery: requested, command, owner, stop }
  let machine = transitionComposerSubmit(submissions.get(owner) ?? createComposerSubmitState<Submission>(), {
    type: "submit",
    creating: !active,
    snapshot,
  })
  const attempt = machine.attempt
  const dispatch = (type: "accepted" | "failed" | "disposed") => {
    machine = transitionComposerSubmit(machine, { type, attempt })
    submissions.set(owner, machine)
    if (active) submissions.set(active.runtime, machine)
    if (current()) setState("submitting", composerSubmitting(machine))
  }
  submissions.set(owner, machine)
  submission.clear(!!command)
  setState("error", "")
  setState("submitting", composerSubmitting(machine))
  const current = () => (active ? active.current() : currentDraft() === draft)
  let optimisticRevision: number | undefined
  let cancelCommit: (() => void) | undefined
  const send = async (target: SubmissionTarget) => {
    const { runtime, sessionID } = target
    const attemptPrompt = command
      ? undefined
      : createPromptAdmission(
          server?.url,
          {
            sessionID,
            ...request,
            delivery: requested,
            metadata: { ...request.metadata, agent: target.localAgent, ...(model ? { model } : {}) },
          },
          saved,
          { catalogUnavailable, idleSend: server?.url === origin && optimisticBusy },
        )
    admission = attemptPrompt
    const delivery = attemptPrompt?.input.delivery ?? requested
    const outgoingModel = attemptPrompt?.input.metadata.model ?? model
    const observed = () => attemptPrompt && runtime.admitted(attemptPrompt.input.id)
    const accepted = () => {
      if (attemptPrompt?.replay && server?.url === origin && !stop?.signal.aborted) {
        const id = attemptPrompt.input.id
        // A reopened queue can confirm this retry without another POST. History alone cannot claim Stop.
        if (delivery === "queue" && runtime.pendingStatus(id) === "queued") targets.set(runtime, id)
        clearStop(sessionID, id)
      }
      dispatch("accepted")
      composerHistory.add(historyPrompt, "normal", command ? undefined : submission.prompt.cards)
      if (!target.current()) return
      runtime.schedule(250)
      void refreshRecentSessions().catch(() => {})
    }
    if (attemptPrompt?.replay && observed()) return accepted()
    if (stop?.signal.aborted) throw stop.signal.reason

    const revision = runtime.pendingRevision()
    if (optimisticBusy && !attemptPrompt?.replay) {
      runtime.setStatus({ type: "busy" })
      optimisticRevision = runtime.statusRevision()
    }
    if (state.session?.revert) {
      runtime.setSession({ ...runtime.view().session, revert: undefined })
    }
    if (delivery === "steer" && attemptPrompt && !attemptPrompt.replay)
      runtime.echo({
        id: attemptPrompt.input.id,
        type: "user",
        text: request.text,
        ...(request.metadata && { metadata: request.metadata }),
        files: request.files.map((file) => ({
          data: "",
          mime: attachments.find((attachment) => attachment.url === file.uri)?.mime ?? "text/plain",
          name: file.name,
          source: { type: "uri" as const, uri: file.uri },
          ...("mention" in file ? { mention: file.mention } : {}),
        })),
        time: { created: Date.now() },
      })

    cancelCommit =
      delivery === "steer" && outgoingModel
        ? selection.trackSessionCommit({ model: outgoingModel, variant: outgoingModel.variant ?? null })
        : undefined
    machine = transitionComposerSubmit(machine, { type: "advance", attempt, phase: "configuring" })
    let admitted
    try {
      await bounded(
        (signal) =>
          Promise.all([
            ...(delivery === "steer"
              ? [target.client.session.switchAgent({ sessionID, agent: target.localAgent }, { signal })]
              : []),
            ...(delivery === "steer" && outgoingModel
              ? [
                  target.client.session.switchModel(
                    {
                      sessionID,
                      model: {
                        id: outgoingModel.modelID,
                        providerID: outgoingModel.providerID,
                        ...(outgoingModel.variant ? { variant: outgoingModel.variant } : {}),
                      },
                    },
                    { signal },
                  ),
                ]
              : []),
            ...(previousRevert ? [target.client.session.revert.clear({ sessionID }, { signal })] : []),
          ]),
        { signal: stop?.signal },
      )
      stop?.signal.throwIfAborted()
      machine = transitionComposerSubmit(machine, { type: "advance", attempt, phase: "sending" })
      if (command) {
        await bounded((signal) =>
          target.client.session.command({ sessionID, name: command, ...request, delivery }, { signal }),
        )
      } else if (attemptPrompt && !observed()) {
        if (server?.url === origin && stop) targets.set(runtime, attemptPrompt.input.id)
        admitted = await bounded((signal) => postPrompt(target, attemptPrompt.input, signal))
      }
    } catch (error) {
      // A snapshot or a delivery event can confirm admission even when HTTP fails.
      if (!observed()) {
        // A missing receipt is not evidence that the service rejected the write.
        // Never manufacture a replacement prompt to resolve an uncertain Stop.
        if (
          server?.url === origin &&
          stop?.signal.aborted &&
          attemptPrompt &&
          machine.status === "running" &&
          machine.phase === "sending"
        ) {
          runtime.dropEcho(attemptPrompt.input.id)
          const id = attemptPrompt.input.id
          const result = await stopSubmitted(target, id)
          if (result === "interrupted" || result === "withdrawn" || result === "shared") return accepted()
          if (!observed()) {
            if (!target.current() || !submission.restore()) {
              saveStop(sessionID, id, { ...submission.prompt, retry: attemptPrompt.retry(error) })
            }
            throw new Error(translateSync("error.stopUnconfirmed"))
          }
          return accepted()
        }
        throw error
      }
    }
    // Aborting the transport cannot retract a write. Wait for admission, then
    // withdraw only this inbox item and interrupt if delivery won the race.
    if (stop?.signal.aborted && attemptPrompt) {
      if (server?.url === origin) await stopSubmitted(target, attemptPrompt.input.id)
      else await interrupt(target, attemptPrompt.input.id)
      return accepted()
    }
    // A peer changing C advances the shared revision without acknowledging B.
    if (admitted && target.current()) {
      const own = server?.url === origin && admitted.id === attemptPrompt?.input.id && !observed()
      if (attemptPrompt?.replay) {
        // A replay can describe delivered work outside loaded history. Keep
        // Stop on its ID without projecting a row before the inbox catches up.
        if (own && admitted.delivery === "queue") runtime.recordReplay(admitted)
      } else if (own || runtime.pendingRevision() === revision) {
        runtime.updatePending((items) => [...items.filter((item) => item.id !== admitted.id), admitted])
      }
    }
    accepted()
  }

  const sending = active
    ? send(active)
    : bounded((signal) => createSession(draft!.api, draft!.directory, server!.localAgent, signal), {
        signal: draft!.signal,
      }).then((session) => {
        if (!current()) return
        // Promote the draft without clearing text typed while creation was pending or hydrating an empty session.
        const choice = localModelSelection.draft.current()
        void activateSession(server!, session, { created: true })
        localModelSelection.draft.set(choice)
        active = captureSessionOwnership()
        if (active) submissions.set(active.runtime, machine)
        restartSessionEventStream()
        return active ? send(active) : undefined
      })

  const completed = sending
    .catch((error) => {
      const mayHaveBeenSent = machine.status === "running" && machine.phase === "sending"
      dispatch("failed")
      cancelCommit?.()
      if (!current()) return
      if (admission) active?.runtime.dropEcho(admission.input.id)
      const restored = submission.restore()
      if (restored) {
        const retry = mayHaveBeenSent || admission?.replay ? admission?.retry(error) : undefined
        restored.target.restore({ ...restored.prompt, retry })
      }
      if (previousRevert && !state.session?.revert) {
        active?.runtime.setSession({ ...active.runtime.view().session, revert: previousRevert })
      }
      if (!stop?.signal.aborted || error !== stop.signal.reason) setState("error", readableError(error))
      if (optimisticBusy && active?.runtime.statusRevision() === optimisticRevision)
        active?.runtime.setStatus(idleStatus)
      active?.runtime.schedule(0)
    })
    .finally(() => {
      if (machine.status === "running") dispatch("disposed")
      if (current()) setState("submitting", composerSubmitting(machine))
    })
  return server?.url === origin ? trackSubmission(completed) : completed
}

export function abortPrompt() {
  const active = captureSessionOwnership()
  const owner = active?.runtime ?? currentDraft()
  if (!owner) return
  const pending = submissions.get(owner)
  if (pending?.status === "running" && pending.snapshot.stop) return abort(pending.snapshot.stop)
  if (!active) return
  if (state.server?.url === origin) {
    const visible = state.sessionMessages.findLast((message) => message.type === "user" || message.type === "idle")
    const submitted = targets.get(active.runtime)
    const queued =
      submitted && (active.runtime.replaying(submitted) || state.sessionPending.some((item) => item.id === submitted))
    const id = queued || visible?.type !== "user" ? submitted : visible.id
    if (id) return void trackSubmission(stopSubmitted(active, id))
    setState("error", translateSync("error.stopUnconfirmed"))
    return
  }
  void interrupt(active)
}

async function stopSubmitted(active: SubmissionTarget, inboxID: string) {
  if (stopping.get(active.runtime) === inboxID) return
  stopping.set(active.runtime, inboxID)
  const result = await bounded((signal) =>
    active.client.experimental.session.stopPrompt({ sessionID: active.sessionID, inboxID }, { signal }),
  ).catch(() => undefined)
  if (stopping.get(active.runtime) !== inboxID) return
  stopping.delete(active.runtime)
  const status = result?.status
  if (!status || status === "unknown" || status === "inactive" || status === "shared") {
    saveStop(active.sessionID, inboxID)
    unresolvedStop()
  } else {
    clearStop(active.sessionID, inboxID)
    if (targets.get(active.runtime) === inboxID) targets.delete(active.runtime)
  }
  if (!active.current()) return status
  if (status === "withdrawn") {
    active.runtime.dropEcho(inboxID)
    active.runtime.withdrawPending(inboxID)
  }
  if (result?.status === "shared") setState("error", translateSync("error.stopShared"))
  if (!result || result.status === "unknown" || result.status === "inactive")
    setState("error", translateSync("error.stopUnconfirmed"))
  active.runtime.schedule(0)
  return status
}

// Standalone deployments use the existing session operation.
function interrupt(active: SubmissionTarget, inboxID?: string) {
  const sessionID = active.sessionID
  return bounded(async (signal) => {
    if (inboxID) await active.client.session.inbox.cancel({ sessionID, inboxID }, { signal })
    return active.client.session.interrupt({ sessionID, resume: true }, { signal })
  })
    .catch((error) => {
      if (active.current()) setState("error", readableError(error))
    })
    .finally(() => {
      if (active.current()) active.runtime.schedule()
    })
}
