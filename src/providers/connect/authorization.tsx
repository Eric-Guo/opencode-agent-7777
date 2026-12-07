import { Button } from "@opencode/ui/button"
import { RedirectPasteForm } from "@opencode/ui/redirect-paste"
import { TextInput } from "@opencode/ui/text-input"
import { createSignal, Show } from "solid-js"
import { useLanguage, type TranslationKey } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import { httpLink } from "./form"
import type { ProviderConnectionController } from "./types"

export function SecretInput(props: {
  label: TranslationKey
  apiKey?: boolean
  busy: boolean
  issue?: boolean
  submit: (value: string) => void
}) {
  const language = useLanguage()
  const [value, setValue] = createSignal("")
  return (
    <form
      class="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (props.busy) return
        const text = value()
        setValue("")
        props.submit(text)
      }}
    >
      <TextInput
        class="!w-full"
        autofocus
        type="password"
        aria-label={language.t(props.label)}
        placeholder={language.t(props.label)}
        autocomplete="off"
        spellcheck={false}
        value={value()}
        invalid={props.issue}
        onInput={(event) => setValue(event.currentTarget.value)}
        readOnly={props.busy}
      />
      <div class="flex justify-end">
        <Button type="submit" variant="submit" disabled={props.busy}>
          {language.t(props.apiKey ? "common.save" : "provider.connect.continue")}
        </Button>
      </div>
    </form>
  )
}

export function OAuthAuthorization(props: { controller: ProviderConnectionController }) {
  const language = useLanguage()
  const view = props.controller.view
  const [paste, setPaste] = createSignal("")
  const pasteError = () => {
    const issue = view().pasteIssue
    if (issue === "required") return { type: "required" } as const
    if (issue) return { type: "rejected", message: language.t(`provider.connect.issue.${issue}`) } as const
  }
  return (
    <Show when={view().authorization}>
      {(authorization) => (
        <div class="flex flex-col gap-3">
          <Show when={authorization().instructions}>
            <p class="whitespace-pre-wrap break-words">{authorization().instructions}</p>
          </Show>
          <Show
            when={httpLink(authorization().url)}
            fallback={<p role="alert">{language.t("provider.connect.link.unavailable")}</p>}
          >
            {(url) => (
              <ExternalLink href={url()} class="self-start">
                {language.t("provider.connect.open")}
              </ExternalLink>
            )}
          </Show>
          <Show
            when={authorization().mode === "code"}
            fallback={
              <p role="status">
                {language.t(view().pasteAccepted ? "provider.connect.pasteAccepted" : "provider.connect.waiting")}
              </p>
            }
          >
            <SecretInput
              label="provider.connect.code"
              busy={view().busy || view().codeLocked}
              issue={!!view().issue}
              submit={props.controller.submitCode}
            />
          </Show>
          <Show when={authorization().mode === "auto" && authorization().paste === true}>
            <RedirectPasteForm
              value={paste()}
              error={pasteError()}
              locked={view().pasteBusy || view().pasteAccepted}
              submitting={view().pasteBusy}
              onInput={setPaste}
              onSubmit={() => {
                if (view().pasteBusy || view().pasteAccepted) return
                const value = paste()
                setPaste("")
                props.controller.submitPaste(value)
              }}
            />
          </Show>
        </div>
      )}
    </Show>
  )
}
