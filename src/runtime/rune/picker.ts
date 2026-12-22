import { ACCEPTED_FILE_EXTENSIONS, type AttachmentPickerLifecycle } from "../platform/file-picker"

// A panel can close without a DOM cancel. Bind callbacks to one input per
// gesture so a late return can never attach files to the next draft.
export function createRunePicker() {
  let retire: (() => void) | undefined
  return async (
    options: { multiple?: boolean },
    onFile: (file: File) => Promise<unknown>,
    lifecycle?: AttachmentPickerLifecycle,
  ) => {
    const signal = lifecycle?.signal
    signal?.throwIfAborted()
    retire?.()
    const input = document.createElement("input")
    input.type = "file"
    input.hidden = true
    input.multiple = !!options.multiple
    // Avoid asking the macOS panel to expand overlapping wildcard and MIME
    // filters. The composer still validates every chosen file.
    input.accept = [...ACCEPTED_FILE_EXTENSIONS, "jpeg"]
      .filter((ext) => !["mp3", "m4a", "wav"].includes(ext))
      .map((ext) => "." + ext)
      .join(",")
    const choice = Promise.withResolvers<File[]>()
    const close = (files: File[]) => {
      if (retire !== supersede) return
      retire = undefined
      signal?.removeEventListener("abort", cancel)
      input.removeEventListener("cancel", cancel)
      input.removeEventListener("change", change)
      input.remove()
      choice.resolve(files)
    }
    const cancel = () => close([])
    const change = () => close(Array.from(input.files ?? []))
    const supersede = () => {
      cancel()
      lifecycle?.retire?.()
    }
    retire = supersede
    signal?.addEventListener("abort", cancel, { once: true })
    input.addEventListener("cancel", cancel)
    input.addEventListener("change", change)
    document.body.append(input)
    try {
      input.showPicker()
      const files = await choice.promise
      if (files.length) lifecycle?.selected()
      for (const file of files) {
        signal?.throwIfAborted()
        await onFile(file)
      }
    } finally {
      cancel()
    }
  }
}
