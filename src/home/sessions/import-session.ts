import { isConflictError, isSessionNotFoundError, type ExperimentalSessionImportInput } from "@opencode/client/promise"
import { showToast } from "@opencode/ui/toast"
import { isRecord } from "@opencode/util/record"
import { createSignal, onCleanup } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { bounded } from "@/runtime/server/operation"
import {
  currentDirectory,
  currentDraft,
  currentRuntime,
  isCurrentDirectory,
} from "@/runtime/server/session-store-compact"
import { readableError } from "@/shell/errors/readable"

function parseTranscript(text: string, invalid: string) {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(invalid)
  }
  if (!isRecord(data) || !isRecord(data.info) || typeof data.info.id !== "string" || !Array.isArray(data.messages)) {
    throw new Error(invalid)
  }
  // The transfer endpoint validates session details and upgrades messages from older exports.
  return { info: data.info as ExperimentalSessionImportInput["info"], messages: data.messages }
}

export function createSessionImport(refresh: VoidFunction) {
  const language = useLanguage()
  const [busy, setBusy] = createSignal(false)
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())

  function choose(input: HTMLInputElement) {
    const owner = currentRuntime() ?? currentDraft()
    const directory = currentDirectory()
    if (!owner || !directory || busy()) return
    const signal = AbortSignal.any([owner.signal, lifetime.signal])
    const current = () => !signal.aborted && isCurrentDirectory(directory)
    input.value = ""
    // Capture the destination at the opening gesture. A late file choice belongs to that directory.
    input.onchange = async () => {
      const file = input.files?.[0]
      input.onchange = null
      if (!file || !current() || busy()) return
      setBusy(true)
      try {
        const session = await bounded(
          async (request) => {
            const text = await file.text()
            request.throwIfAborted()
            if (!current()) return
            const data = parseTranscript(text, language.t("session.import.invalid"))
            return owner.api.experimental.session.import({ ...data, location: { directory } }, { signal: request })
          },
          { signal },
        )
        if (!session || !current()) return
        refresh()
        showToast({
          variant: "success",
          title: language.t("session.import.success"),
          description: session.title || session.id,
        })
      } catch (error) {
        if (!current()) return
        const description = isConflictError(error)
          ? language.t("session.import.exists")
          : isSessionNotFoundError(error)
            ? language.t("session.import.missingParent", { id: error.sessionID })
            : readableError(error)
        showToast({ variant: "error", title: language.t("session.import.failed"), description })
      } finally {
        setBusy(false)
      }
    }
    input.click()
  }

  return { busy, choose }
}
