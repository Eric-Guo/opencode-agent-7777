import type { DataProvider } from "@opencode/session-ui/context"
import { type ComponentProps, createMemo } from "solid-js"
import { ChatTranscript } from "@/nexus/transcript"
import { timelineProviderCatalog } from "@/providers/catalog/providers"
import { SessionUIProvider } from "@/shell/routes/session-ui-provider"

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
