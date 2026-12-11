import { DataProvider } from "@opencode/session-ui/context"
import { createMarkdownEcharts } from "@opencode/session-ui/markdown-echarts"
import { MarkdownProvider } from "@opencode/session-ui/context/markdown"
import { showToast } from "@opencode/ui/toast"
import { parsePathLineSuffix } from "@opencode/util/path"
import { createMemo, type ComponentProps } from "solid-js"
import { ChatTranscript } from "@/nexus/transcript"
import { timelineProviderCatalog } from "@/providers/catalog/providers"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings } from "@/settings/model"
import { readableError } from "@/shell/errors/readable"
import { resolveFilePath } from "@/workspaces/files/path"

export function NexusMessageTimeline(props: ComponentProps<typeof ChatTranscript>) {
  const provider = createMemo(() => timelineProviderCatalog(props.chat.s.snapshot.turns))
  const data = createMemo<ComponentProps<typeof DataProvider>["data"]>(() => ({
    provider: provider(),
    session: [],
    session_status: { [props.chat.s.id]: { type: props.chat.s.snapshot.busy ? "busy" : "idle" } },
    session_diff: {},
  }))
  return (
    <SessionUIProvider directory="" data={data()}>
      <ChatTranscript {...props} />
    </SessionUIProvider>
  )
}

export function SessionUIProvider(props: ComponentProps<typeof DataProvider>) {
  const language = useLanguage()
  const settings = useSettings()
  const codeBlocks = createMarkdownEcharts(language.t)
  const openLocalFile = async (path: string) => {
    try {
      const local = parsePathLineSuffix(path).path.replace(/^sandbox:\/(?=[a-z]:\/)/i, "")
      const target = resolveFilePath(props.directory, local)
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
        openLocalFile={window.api?.openPath ? openLocalFile : undefined}
      >
        {props.children}
      </MarkdownProvider>
    </DataProvider>
  )
}
