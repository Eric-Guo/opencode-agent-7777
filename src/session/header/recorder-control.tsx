import { type AudioStatus } from "@opencode/client/promise"
import { Icon } from "@opencode/ui/icon"
import { SegmentedControl, SegmentedControlItem } from "@opencode/ui/segmented-control"
import { createEffect, createMemo, untrack, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { FETCH_MESSAGE_LIMIT } from "@/constants/session"
import { useLanguage } from "@/runtime/i18n/language"
import { rune, trackSubmission } from "@/runtime/rune/state"
import { createServerSdk } from "@/runtime/server/client-compact"
import { createSession } from "@/runtime/server/global-sync/session-load-current"
import { bounded } from "@/runtime/server/operation"
import { activateCreatedSession } from "@/runtime/server/sync-session-compact"
import { currentDirectory, currentDraft, currentRuntime, state, setState } from "@/runtime/server/session-store-compact"
import { captureSessionOwnership } from "@/session/session-ownership"
import { readableError } from "@/shell/errors/readable"

type SavedRecording = { recordingID: string; path: string; created: boolean }
export type RecorderRecordingClient<Audio = Uint8Array> = {
  start(): Promise<AudioStatus>
  stop(input: { readonly recordingID: string }): Promise<Audio>
  release(input: { readonly recordingID: string }): Promise<void>
  status(): Promise<AudioStatus>
}

type RecorderAction = "start" | "stop" | "status"

export type RecorderDestination<Audio = Uint8Array> = {
  save(audio: Audio, filename: string): Promise<string>
  transcribe(audio: Audio): Promise<unknown>
}

export function createRecorderController<Audio>(
  client: Accessor<RecorderRecordingClient<Audio> | undefined>,
  onError: (error: unknown) => void,
  destination: Accessor<RecorderDestination<Audio>>,
) {
  const [recorder, setRecorder] = createStore<{
    status: AudioStatus | undefined
    pending: RecorderAction | undefined
    unsaved: boolean
    saved: { recordingID: string; path: string } | undefined
  }>({
    status: undefined,
    pending: undefined,
    unsaved: false,
    saved: undefined,
  })
  let retained:
    | {
        audio: Audio
        filename: string
        recordingID: string
        recording: RecorderRecordingClient<Audio>
        target: RecorderDestination<Audio>
      }
    | undefined

  let saving: { id: string; target: RecorderDestination<Audio> } | undefined
  const canStop = () =>
    recorder.unsaved ||
    (!!recorder.status?.recordingID && recorder.status.state !== "failed" && recorder.status.recordingID !== recorder.saved?.recordingID)
  const canStart = () => !canStop() && !recorder.status?.active

  const requestStatus = async (action: Exclude<RecorderAction, "stop">) => {
    if (recorder.pending) return
    if (action === "start" && !canStart()) return
    const recording = client()
    if (!recording) return

    setRecorder("pending", action)
    try {
      if (action === "status" && recorder.saved && recorder.saved.recordingID === recorder.status?.recordingID) {
        // The saved file is authoritative. Retry cleanup only, never transcription.
        await recording.release({ recordingID: recorder.saved.recordingID }).catch(onError)
      }
      const result = await recording[action]()
      setRecorder("status", { ...result })
      if (action === "start") setRecorder("saved", undefined)
      if (saving && saving.id !== result.recordingID) saving = undefined
    } catch (error) {
      if (action === "start") {
        const result = await recording.status().catch(() => undefined)
        if (result) setRecorder("status", { ...result })
      }
      onError(error)
    } finally {
      setRecorder("pending", undefined)
    }
  }

  const stop = async (clicked?: RecorderDestination<Audio>) => {
    if (recorder.pending) return
    const recording = retained?.recording ?? client()
    if (!recording) return

    setRecorder("pending", "stop")
    try {
      if (!retained) {
        // Capture the destination before stopping; switching sessions while saving
        // must not send the recording to a different workspace or conversation.
        const selected = saving?.target ?? clicked ?? destination()
        let status = recorder.status
        if (!status?.recordingID) {
          status = await recording.status()
          setRecorder("status", { ...status })
        }
        if (!status.recordingID || !canStop()) return
        // A recovered capture can share its timestamp with another unreleased recording.
        const filename = `record_${status.startedAt ?? Date.now()}_${encodeURIComponent(status.recordingID)}.mp3`
        saving = { id: status.recordingID, target: selected }
        const audio = await recording.stop({ recordingID: status.recordingID })
        saving = undefined
        retained = { audio, filename, recordingID: status.recordingID, recording, target: selected }
        setRecorder("unsaved", true)
        setRecorder("status", { ...status, active: false, state: "completed" })
      }

      const saved = await retained.target.save(retained.audio, retained.filename)
      const { audio, target, recordingID } = retained
      // A failed save keeps the bytes for retry and prevents Start from replacing
      // the backend's only recording. Once saved, Stop must never resubmit it.
      retained = undefined
      setRecorder({ unsaved: false, saved: { recordingID, path: saved } })

      // Release only after persistence succeeds. Cleanup failure must not prevent
      // transcription of the already saved recording.
      try {
        await recording.release({ recordingID })
      } catch (error) {
        onError(error)
      }

      // Status is informational: its failure must not discard or block saved audio.
      try {
        const result = await recording.status()
        setRecorder("status", { ...result })
      } catch (error) {
        onError(error)
      }
      await target.transcribe(audio)
    } catch (error) {
      // A peer may already have stopped, or the host may have stopped but failed to save.
      if (saving) {
        const result = await recording.status().catch(() => undefined)
        if (result) {
          setRecorder("status", { ...result })
          if (result.recordingID !== saving.id) saving = undefined
        }
      }
      onError(error)
    } finally {
      setRecorder("pending", undefined)
    }
  }

  const onChange = (action: string | null) => {
    if (action === "start" || action === "status") return requestStatus(action)
    if (action === "stop") {
      if (recorder.pending) return Promise.resolve()
      const id = retained?.recordingID ?? recorder.status?.recordingID
      if (!id || !navigator.locks) return stop()
      // Stop reads are intentionally repeatable until the save succeeds. Only
      // one window may publish a capture. Closing its document releases the lock.
      try {
        const target = retained?.target ?? saving?.target ?? destination()
        return navigator.locks.request("plm-meeting:" + id, { ifAvailable: true }, async (lock) => {
          if (lock && (retained?.recordingID ?? recorder.status?.recordingID) === id) await stop(target)
        }).catch(onError)
      } catch (error) {
        onError(error)
      }
    }
    return Promise.resolve()
  }

  return {
    state: recorder,
    canStart,
    canStop,
    refreshStatus: () => requestStatus("status"),
    onChange,
  }
}

export function RecorderControl(props: { onStatusSummaryChange?: (summary: string) => void }) {
  const language = useLanguage()
  const host = rune()
  async function meeting<T>(op: string, item?: string, session?: string): Promise<T> {
    if (!host) throw new Error(language.t("error.sessionNotReady"))
    const response = await host.meetingRequest(op, item, session)
    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      throw new Error(error.message ?? language.t("error.requestFailed"))
    }
    return response.status === 204 ? (undefined as T) : response.json()
  }
  const recordingClient = createMemo(() => {
    if (host) return {
      start: () => meeting<AudioStatus>("meetingRecordingStart"),
      status: () => meeting<AudioStatus>("meetingRecordingStatus"),
      stop: (input: { recordingID: string }) => meeting<SavedRecording>("meetingRecordingStop", input.recordingID),
      release: (input: { recordingID: string }) => meeting<void>("meetingRecordingRelease", input.recordingID),
    }
    const server = state.server
    if (!server) return
    return createServerSdk(server).client.audio.recording
  })
  const recorder = createRecorderController<Uint8Array | SavedRecording>(
    recordingClient,
    (error) => setState("error", readableError(error)),
    () => {
      const draft = currentDraft()
      const active = draft ? undefined : captureSessionOwnership()
      const client = active?.client ?? draft?.api
      const directory = currentDirectory()
      const server = state.server
      if (!client || !directory || !server) throw new Error(language.t("error.sessionNotReady"))
      return {
        async save(audio, filename) {
          if (!(audio instanceof Uint8Array)) return audio.path
          const result = await client.file.write({ location: { directory }, path: filename, payload: audio })
          return result.data.path
        },
        async transcribe(audio) {
          // Another window or an earlier Stop has already published this file.
          if (!(audio instanceof Uint8Array) && !audio.created) {
            throw new Error(language.t("recorder.review", { path: audio.path }))
          }
          // Stop and persist the audio before making a draft depend on session creation.
          const sessionID =
            active?.sessionID ??
            (await bounded(async (signal) => {
              const session = await createSession(client, directory, server.localAgent, signal)
              if (draft && currentDraft() === draft) activateCreatedSession(server, session)
              return session.id
            }))
          if (audio instanceof Uint8Array) await client.audio.transcriptions({ sessionID, payload: audio })
          if (!(audio instanceof Uint8Array)) {
            const reply = await meeting<{ messageID: string }>("meetingRecordingTranscribe", audio.recordingID, sessionID)
              .catch(() => undefined)
            const history = await client.message.list({ sessionID, order: "desc", limit: FETCH_MESSAGE_LIMIT })
              .catch(() => undefined)
            const found = history?.data.some(
              (message) =>
                message.id === reply?.messageID &&
                message.type === "assistant" &&
                message.time.completed &&
                message.content.some(
                  (part) =>
                    part.type === "tool" &&
                    part.name === "audio_transcriptions" &&
                    part.state.status === "completed" &&
                    part.state.content.some((item) => item.type === "text" && item.text.trim()),
                ),
            )
            if (!found) {
              if (state.session?.id === sessionID) await currentRuntime()?.refreshMessages(FETCH_MESSAGE_LIMIT)
              throw new Error(language.t("recorder.review", { path: audio.path }))
            }
          }
          if (state.session?.id === sessionID) await currentRuntime()?.refreshMessages(FETCH_MESSAGE_LIMIT)
        },
      }
    },
  )
  let initializedServerUrl: string | undefined

  createEffect(() => {
    const serverUrl = state.server?.url
    if (!serverUrl || initializedServerUrl === serverUrl) return
    initializedServerUrl = serverUrl
    untrack(() => void recorder.refreshStatus())
  })

  const recording = () => recorder.state.status?.active === true
  const stopping = () => recording() && recorder.state.pending === "stop"
  const selected = () => (recording() ? "start" : null)
  const statusSummary = () => {
    const status = recorder.state.status
    if (stopping()) return language.t("recorder.stopping")
    if (!status) return language.t("recorder.status.fetch")
    const summary = language.t("recorder.status.summary", {
      state: status.state,
      duration: (status.durationMs / 1000).toFixed(1),
      progress: status.progress,
    })
    return recorder.state.saved
      ? language.t("recorder.status.saved", { summary, path: recorder.state.saved.path })
      : summary
  }

  createEffect(() => props.onStatusSummaryChange?.(statusSummary()))

  return (
    <div title={statusSummary()}>
      <SegmentedControl
        value={selected()}
        onChange={(action) => {
          const request = recorder.onChange(action)
          if (host && action === "stop") void trackSubmission(request)
        }}
        disabled={!!recorder.state.pending}
        class="segmented-control-v2--fit-content"
        aria-label={language.t("recorder.label")}
      >
        <SegmentedControlItem value="start" disabled={!recorder.canStart()}>
          <span class="inline-flex items-center gap-1.5">
            <Icon
              name="record-start"
              size="small"
              style={recording() ? { color: "var(--v2-state-fg-danger)" } : undefined}
            />
            <span class="max-[960px]:hidden">
              {stopping() ? language.t("recorder.stopping") : recording() ? language.t("recorder.recording") : language.t("recorder.start")}
            </span>
          </span>
        </SegmentedControlItem>
        <SegmentedControlItem value="stop" disabled={!recorder.canStop()}>
          <span class="inline-flex items-center gap-1.5">
            <Icon name="record-stop" size="small" />
            <span class="max-[960px]:hidden">{language.t("recorder.stop")}</span>
          </span>
        </SegmentedControlItem>
        <SegmentedControlItem value="status">
          <span class="inline-flex items-center gap-1.5">
            <Icon name="record-status" size="small" />
            <span class="max-[960px]:hidden">{language.t("recorder.status")}</span>
          </span>
        </SegmentedControlItem>
      </SegmentedControl>
      <span class="sr-only" aria-live="polite">
        {statusSummary()}
      </span>
    </div>
  )
}
