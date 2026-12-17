import type { SessionInfo, SessionMessageInfo } from "@opencode/client/promise"
import { File } from "@opencode/session-ui/file"
import { Markdown } from "@opencode/session-ui/markdown"
import { Accordion } from "@opencode/ui/accordion"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { StickyAccordionHeader } from "@opencode/ui/sticky-accordion-header"
import { checksum } from "@opencode/util/encode"
import { createMemo, createUniqueId, For, Show } from "solid-js"
import { useLanguage, type TranslationKey } from "@/runtime/i18n/language"
import type { SessionRuntime } from "@/runtime/server/runtime"
import type { SessionExporter } from "@/session/commands/export-session"
import { createSessionContextFormatter } from "./format"
import { contextMessageCounts, type ContextUsageStats } from "./model"

type StatsProps = { stats: ContextUsageStats; cost: string }
type Format = ReturnType<typeof createSessionContextFormatter>

// The public GUI plugin exposes the indicator; its full tab requires a plugin host.
export default function SessionContextTab(props: StatsProps & { runtime: SessionRuntime; exporter: SessionExporter }) {
  const language = useLanguage()
  const format = createMemo(() => createSessionContextFormatter(language.intl()))
  return (
    <div class="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-13-regular" data-scrollable>
      <SessionContextStats stats={props.stats} cost={props.cost} format={format()} />
      <SessionContextMessages
        format={format()}
        messages={props.runtime.view().sessionMessages}
        exporting={props.exporter.exporting()}
        onExport={() => {
          if (props.runtime.alive()) void props.exporter.export({ sessionID: props.runtime.id, api: props.runtime.api })
        }}
      />
    </div>
  )
}

function ContextTime(props: { value: ReturnType<Format["time"]> }) {
  return (
    <Show when={props.value} fallback="—">
      {(time) => <time dateTime={time().iso}>{time().text}</time>}
    </Show>
  )
}

function SessionContextStats(props: StatsProps & { format: Format }) {
  const language = useLanguage()
  const number = (value: number | undefined) => props.format.number(value)
  const times = [
    { label: "context.sessionCreated", read: () => props.stats.session?.time.created },
    { label: "context.lastActivity", read: () => props.stats.message?.time.created },
  ] as const
  const rows = [
    { label: "context.input", read: (tokens) => tokens.input },
    { label: "context.output", read: (tokens) => tokens.output },
    { label: "context.reasoning", read: (tokens) => tokens.reasoning },
    { label: "context.cacheRead", read: (tokens) => tokens.cache.read },
    { label: "context.cacheWrite", read: (tokens) => tokens.cache.write },
  ] satisfies { label: TranslationKey; read: (tokens: SessionInfo["tokens"]) => number }[]

  return (
    <>
      <p class="mb-4 pt-4 text-text-weak">{language.t("context.description")}</p>
      <dl class="mb-5 grid grid-cols-2 gap-x-4 gap-y-3">
        <div>
          <dt class="text-12-regular text-text-weak">{language.t("context.provider")}</dt>
          <dd class="break-words">{props.stats.model?.providerName ?? props.stats.message?.model.providerID ?? "—"}</dd>
        </div>
        <div>
          <dt class="text-12-regular text-text-weak">{language.t("context.model")}</dt>
          <dd class="break-words">{props.stats.model?.name ?? props.stats.message?.model.id ?? "—"}</dd>
        </div>
        <div>
          <dt class="text-12-regular text-text-weak">{language.t("context.limit")}</dt>
          <dd>{number(props.stats.model?.limit.context)}</dd>
        </div>
        <div>
          <dt class="text-12-regular text-text-weak">{language.t("usage.usage")}</dt>
          <dd>{props.stats.usage === undefined ? "—" : `${number(props.stats.usage)}%`}</dd>
        </div>
        <For each={times}>
          {(item) => (
            <div>
              <dt class="text-12-regular text-text-weak">{language.t(item.label)}</dt>
              <dd>
                <ContextTime value={props.format.time(item.read())} />
              </dd>
            </div>
          )}
        </For>
      </dl>
      <Show when={!props.stats.message}>
        <p class="mb-3 text-text-weak" role="status">
          {language.t("context.unavailable")}
        </p>
      </Show>
      <table class="w-full border-collapse text-left tabular-nums">
        <caption class="sr-only">{language.t("context.tokens")}</caption>
        <thead>
          <tr class="border-b border-border-weak-base text-12-regular text-text-weak">
            <th scope="col" class="py-2 font-medium">
              {language.t("usage.tokens")}
            </th>
            <th scope="col" class="px-2 py-2 text-right font-medium">
              {language.t("context.latest")}
            </th>
            <th scope="col" class="py-2 text-right font-medium">
              {language.t("context.sessionTotal")}
            </th>
          </tr>
        </thead>
        <tbody>
          <For each={rows}>
            {(row) => (
              <tr class="border-b border-border-weak-base">
                <th scope="row" class="py-2 font-normal">
                  {language.t(row.label)}
                </th>
                <td class="px-2 py-2 text-right">
                  {number(props.stats.message && row.read(props.stats.message.tokens))}
                </td>
                <td class="py-2 text-right">{number(props.stats.session && row.read(props.stats.session.tokens))}</td>
              </tr>
            )}
          </For>
          <tr>
            <th scope="row" class="py-2 font-medium">
              {language.t("context.total")}
            </th>
            <td class="px-2 py-2 text-right font-medium">{number(props.stats.total)}</td>
            <td class="py-2 text-right font-medium">{number(props.stats.sessionTotal)}</td>
          </tr>
        </tbody>
      </table>
      <dl class="mt-4 flex items-center justify-between gap-4 border-t border-border-weak-base pt-4">
        <dt class="text-text-weak">{language.t("context.cost")}</dt>
        <dd class="tabular-nums">{props.cost}</dd>
      </dl>
    </>
  )
}

function SessionContextMessages(props: {
  messages: readonly SessionMessageInfo[]
  format: Format
  exporting: boolean
  onExport: () => void
}) {
  const language = useLanguage()
  const counts = createMemo(() => contextMessageCounts(props.messages))
  const labels = [
    { key: "all", label: "context.messages" },
    { key: "user", label: "context.userMessages" },
    { key: "assistant", label: "context.assistantMessages" },
  ] as const
  const systemPrompt = createMemo(() => props.messages.findLast((message) => message.type === "system")?.text.trim())

  return (
    <section class="mt-5 border-t border-border-weak-base pt-4" aria-label={language.t("context.inspect")}>
      <dl class="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <For each={labels}>
          {(item) => (
            <div class="flex items-baseline gap-1.5">
              <dt class="text-12-regular text-text-weak">{language.t(item.label)}</dt>
              <dd class="tabular-nums">{props.format.number(counts()[item.key])}</dd>
            </div>
          )}
        </For>
      </dl>
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p class="text-12-regular text-text-weak">{language.t("context.loadedHistory")}</p>
        <Button size="small" variant="ghost" disabled={props.exporting} onClick={props.onExport}>
          <Show when={props.exporting} fallback={<Icon name="download" size="small" />}>
            <Loader />
          </Show>
          {language.t("command.session.export")}
        </Button>
      </div>
      <Accordion multiple>
        <Accordion.Item value="system">
          <Accordion.Header>
            <Accordion.Trigger class="flex w-full items-center justify-between gap-2 py-2 text-left">
              <span>{language.t("context.systemPrompt")}</span>
              <Icon name="chevron-grabber-vertical" size="small" class="shrink-0 text-text-weak" />
            </Accordion.Trigger>
          </Accordion.Header>
          <Accordion.Content>
            <Show
              when={systemPrompt()}
              fallback={<p class="py-2 text-text-weak">{language.t("context.noSystemPrompt")}</p>}
            >
              {(prompt) => (
                <div class="min-w-0 rounded-md border border-border-weak-base p-3">
                  <Markdown text={prompt()} />
                </div>
              )}
            </Show>
          </Accordion.Content>
        </Accordion.Item>
        <Accordion.Item value="messages">
          <Accordion.Header>
            <Accordion.Trigger class="flex w-full items-center justify-between gap-2 py-2 text-left">
              <span>{language.t("context.rawMessages")}</span>
              <Icon name="chevron-grabber-vertical" size="small" class="shrink-0 text-text-weak" />
            </Accordion.Trigger>
          </Accordion.Header>
          {/* Clip without creating a scroll container between sticky message headers and the dialog. */}
          <Accordion.Content class="overflow-clip">
            <Show
              when={props.messages.length}
              fallback={<p class="py-2 text-text-weak">{language.t("context.noMessages")}</p>}
            >
              <Accordion multiple>
                <For each={props.messages}>{(message) => <RawMessage message={message} format={props.format} />}</For>
              </Accordion>
            </Show>
          </Accordion.Content>
        </Accordion.Item>
      </Accordion>
    </section>
  )
}

function RawMessage(props: { message: SessionMessageInfo; format: Format }) {
  const timeID = createUniqueId()
  const label = () => `${props.message.type} • ${props.message.id}`
  return (
    <Accordion.Item value={props.message.id}>
      <StickyAccordionHeader>
        <Accordion.Trigger
          aria-label={label()}
          aria-describedby={timeID}
          class="flex h-auto min-h-8 w-full items-center gap-2 py-2 text-left"
        >
          <span class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-12-regular">
            <span class="min-w-0 break-all font-mono">{label()}</span>
            <span id={timeID} class="text-text-weak tabular-nums">
              <ContextTime value={props.format.time(props.message.time.created)} />
            </span>
          </span>
          <Icon name="chevron-grabber-vertical" size="small" class="shrink-0 text-text-weak" />
        </Accordion.Trigger>
      </StickyAccordionHeader>
      <Accordion.Content>
        <RawMessageContent message={props.message} />
      </Accordion.Content>
    </Accordion.Item>
  )
}

function RawMessageContent(props: { message: SessionMessageInfo }) {
  const file = createMemo(() => {
    const contents = JSON.stringify(props.message, null, 2)
    return { name: `${props.message.type}-${props.message.id}.json`, contents, cacheKey: checksum(contents) }
  })
  return <File mode="text" file={file()} overflow="wrap" class="min-w-0 select-text" />
}
