import type { SessionInfo, SessionStatus } from "@opencode/client/promise"
import { DataProvider } from "@opencode/session-ui/context"
import { MarkdownProvider, type ReadMarkdownImage } from "@opencode/session-ui/context/markdown"
import { showToast } from "@opencode/ui/toast"
import { parsePathLineSuffix } from "@opencode/util/path"
import { createMemo, type Accessor, type ComponentProps } from "solid-js"
import { readProviderCatalog } from "@/providers/catalog/providers"
import { useLanguage } from "@/runtime/i18n/language"
import { readLocalImage } from "@/runtime/server/image"
import type { SessionRuntime } from "@/runtime/server/runtime"
import { currentRuntime, state } from "@/runtime/server/session-store-compact"
import { sessionDirectory } from "@/session/directory"
import { createMarkdownEcharts } from "@/session/timeline/markdown-echarts"
import { useSettings } from "@/settings/model"
import { readableError } from "@/shell/errors/readable"
import { resolveFilePath } from "@/workspaces/files/path"

export function createSessionTimelineData(
  readSession: Accessor<SessionInfo | undefined>,
  status: Accessor<SessionStatus>,
): Accessor<ComponentProps<typeof DataProvider>["data"]> {
  const session = createMemo(readSession)
  const provider = createMemo(() => {
    const selected = session()
    const catalog = currentRuntime()?.data
    return selected && catalog && readProviderCatalog(catalog, sessionDirectory(selected))
  })
  const sessions = createMemo(() => {
    const selected = session()
    return selected ? [selected, ...state.recentSessions.filter((child) => child.parentID === selected.id)] : []
  })
  return createMemo(() => {
    const id = session()?.id
    return { provider: provider(), session: sessions(), session_status: id ? { [id]: status() } : {}, session_diff: {} }
  })
}

export function SessionUIProvider(
  props: ComponentProps<typeof DataProvider> & {
    runtime?: SessionRuntime
    references?: { title: (id: string) => string | undefined; reference: (id: string) => void }
  },
) {
  const language = useLanguage()
  const settings = useSettings()
  const codeBlocks = createMarkdownEcharts()
  const directory = createMemo(() => props.directory)
  const readImage = createMemo<ReadMarkdownImage | undefined>(() => {
    const runtime = props.runtime
    const root = directory()
    if (!runtime || !root) return
    return (path, signal) => readLocalImage(runtime.api, root, path, AbortSignal.any([signal, runtime.signal]))
  })
  const openLocalFile = async (path: string) => {
    try {
      const target = resolveFilePath(directory(), parsePathLineSuffix(path).path)
      const error = await window.api?.openPath?.(target)
      if (error) throw new Error(error)
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("toast.file.open.failed.title"),
        description: readableError(error),
      })
    }
  }

  return (
    <DataProvider {...props}>
      <MarkdownProvider
        codeBlocks={codeBlocks}
        codeWrap={settings.general.wrapCodeBlocks()}
        readImage={readImage()}
        sessionTitle={props.references?.title}
        openSession={props.references?.reference}
        openLocalFile={window.api?.openPath ? openLocalFile : undefined}
      >
        {props.children}
      </MarkdownProvider>
    </DataProvider>
  )
}
