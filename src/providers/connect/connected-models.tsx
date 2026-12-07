import { Button } from "@opencode/ui/button"
import { createUniqueId, For, Show } from "solid-js"
import type { ModelOption } from "@/providers/models/models"
import { ProviderModelIcon } from "@/providers/models/provider-group"
import { useLanguage } from "@/runtime/i18n/language"

export function ConnectedModels(props: {
  models: ModelOption[]
  busy: boolean
  select: (model: ModelOption) => void
  refresh: () => void
  done: () => void
}) {
  const language = useLanguage()
  return (
    <section aria-label={language.t("provider.connect.models")} class="flex min-h-0 flex-col gap-3">
      <div role="status">
        <p class="font-medium text-v2-text-text-base">{language.t("provider.connect.models.connected")}</p>
        <Show
          when={props.busy}
          fallback={
            <Show when={!props.models.length}>
              <p>{language.t("provider.connect.models.empty")}</p>
            </Show>
          }
        >
          <p>{language.t("provider.connect.loading")}</p>
        </Show>
      </div>
      <Show when={props.models.length}>
        <h3 class="font-medium text-v2-text-text-base">{language.t("provider.connect.models")}</h3>
        <ul class="flex max-h-64 flex-col gap-1 overflow-y-auto">
          <For each={props.models}>
            {(model) => {
              const provider = createUniqueId()
              return (
                <li>
                  <Button
                    variant="ghost"
                    class="flex w-full !justify-start"
                    onClick={() => props.select(model)}
                    aria-label={model.name}
                    aria-describedby={provider}
                  >
                    <ProviderModelIcon provider={model.provider} class="shrink-0" />
                    <span class="truncate">{model.name}</span>
                    <span id={provider} class="ms-auto truncate text-v2-text-text-muted">
                      {model.provider.name}
                    </span>
                  </Button>
                </li>
              )
            }}
          </For>
        </ul>
      </Show>
      <div class="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={props.busy} onClick={props.refresh}>
          {language.t("provider.connect.models.refresh")}
        </Button>
        <Button variant="neutral" onClick={props.done}>
          {language.t("provider.connect.done")}
        </Button>
      </div>
    </section>
  )
}
