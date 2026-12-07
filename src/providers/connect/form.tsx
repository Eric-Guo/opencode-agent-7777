import type { FormField, FormValue } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { Checkbox } from "@opencode/ui/checkbox"
import { TextInput } from "@opencode/ui/text-input"
import { createSignal, createUniqueId, For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import type { FieldIssue, ProviderConnectionController } from "./types"

export function httpLink(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === "https:" || url.protocol === "http:") return url.href
  } catch {
    return undefined
  }
}

export function ConnectionForm(props: { controller: ProviderConnectionController }) {
  const language = useLanguage()
  const view = props.controller.view
  return (
    <form
      class="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        props.controller.submitForm()
      }}
    >
      <For each={view().fields}>
        {(field) => (
          <ConnectionField
            field={field}
            value={Object.hasOwn(view().answers, field.key) ? view().answers[field.key] : undefined}
            issue={Object.hasOwn(view().fieldErrors, field.key) ? view().fieldErrors[field.key] : undefined}
            disabled={view().busy}
            setValue={(value) => props.controller.setField(field.key, value)}
            acknowledge={() => props.controller.acknowledge(field.key)}
          />
        )}
      </For>
      <div class="flex justify-end">
        <Button type="submit" variant="submit" disabled={view().busy}>
          {language.t("provider.connect.continue")}
        </Button>
      </div>
    </form>
  )
}

function fieldLimit(field: FormField, issue: FieldIssue) {
  switch (issue) {
    case "minimum":
      return "minimum" in field ? field.minimum : undefined
    case "maximum":
      return "maximum" in field ? field.maximum : undefined
    case "min-length":
      return field.type === "string" ? field.minLength : undefined
    case "max-length":
      return field.type === "string" ? field.maxLength : undefined
    case "min-items":
      return field.type === "multiselect" ? field.minItems : undefined
    case "max-items":
      return field.type === "multiselect" ? field.maxItems : undefined
  }
}

function ConnectionField(props: {
  field: FormField
  value: FormValue | undefined
  issue: FieldIssue | undefined
  disabled: boolean
  setValue: (value: FormValue | undefined) => void
  acknowledge: () => void
}) {
  const language = useLanguage()
  const id = createUniqueId()
  const description = () =>
    [props.field.description && `${id}-description`, props.issue && `${id}-error`].filter(Boolean).join(" ") ||
    undefined
  const required = () => props.field.type === "external" || props.field.required
  const text = () => (typeof props.value === "string" || typeof props.value === "number" ? String(props.value) : "")
  const selected = () => (Array.isArray(props.value) ? props.value : [])
  const [custom, setCustom] = createSignal("")
  const addCustom = () => {
    const value = custom().trim()
    if (!value) return
    props.setValue([...new Set([...selected(), value])])
    setCustom("")
  }

  return (
    <fieldset class="flex flex-col gap-1.5" disabled={props.disabled} aria-describedby={description()}>
      <legend class="mb-1 font-medium text-v2-text-text-base">
        {props.field.title ?? props.field.key}
        <Show when={!required()}>
          <span class="ms-2 text-xs font-normal text-v2-text-text-muted">
            {language.t("provider.connect.optional")}
          </span>
        </Show>
      </legend>
      <Show when={props.field.description}>
        <p id={`${id}-description`}>{props.field.description}</p>
      </Show>
      <Switch>
        <Match when={props.field.type === "external" && props.field}>
          {(field) => (
            <Show
              when={httpLink(field().url)}
              fallback={<p role="alert">{language.t("provider.connect.link.unavailable")}</p>}
            >
              {(link) => (
                <>
                  <ExternalLink href={link()} class="self-start">
                    {language.t("provider.connect.link.open")}
                  </ExternalLink>
                  <Checkbox
                    appearance="compact"
                    checked={props.value === true}
                    disabled={props.value === true || props.disabled}
                    onChange={(checked) => checked && props.acknowledge()}
                  >
                    {language.t("provider.connect.link.acknowledge")}
                  </Checkbox>
                </>
              )}
            </Show>
          )}
        </Match>
        <Match when={props.field.type === "boolean"}>
          <select
            class="w-full rounded-md border border-v2-border-border-muted bg-transparent px-2 py-1.5"
            aria-label={props.field.title ?? props.field.key}
            aria-required={required()}
            aria-invalid={!!props.issue}
            aria-describedby={description()}
            value={typeof props.value === "boolean" ? String(props.value) : ""}
            onChange={(event) => {
              const value = event.currentTarget.value
              props.setValue(value === "" ? undefined : value === "true")
            }}
          >
            <option value="">{language.t("provider.connect.select.placeholder")}</option>
            <option value="true">{language.t("provider.connect.yes")}</option>
            <option value="false">{language.t("provider.connect.no")}</option>
          </select>
        </Match>
        <Match when={props.field.type === "multiselect" && props.field}>
          {(field) => {
            const options = () => [
              ...field().options,
              ...selected()
                .filter((value) => !field().options.some((option) => option.value === value))
                .map((value) => ({ value, label: value, description: undefined })),
            ]
            return (
              <>
                <For each={options()}>
                  {(option) => (
                    <Checkbox
                      appearance="compact"
                      description={option.description}
                      checked={selected().includes(option.value)}
                      onChange={(checked) =>
                        props.setValue(
                          checked
                            ? [...selected(), option.value]
                            : selected().filter((value) => value !== option.value),
                        )
                      }
                    >
                      {option.label}
                    </Checkbox>
                  )}
                </For>
                <Show when={field().custom}>
                  <div class="flex items-center gap-2">
                    <TextInput
                      class="min-w-0 flex-1"
                      aria-label={language.t("provider.connect.custom")}
                      placeholder={language.t("provider.connect.custom")}
                      value={custom()}
                      autocomplete="off"
                      onInput={(event) => setCustom(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" || event.isComposing) return
                        event.preventDefault()
                        addCustom()
                      }}
                    />
                    <Button type="button" variant="neutral" onClick={addCustom} disabled={!custom().trim()}>
                      {language.t("provider.connect.custom.add")}
                    </Button>
                  </div>
                </Show>
              </>
            )
          }}
        </Match>
        <Match when={props.field.type === "string" && !props.field.custom && props.field.options && props.field}>
          {(field) => (
            <select
              class="w-full rounded-md border border-v2-border-border-muted bg-transparent px-2 py-1.5"
              aria-label={field().title ?? field().key}
              aria-required={required()}
              aria-invalid={!!props.issue}
              aria-describedby={description()}
              value={String(field().options?.findIndex((option) => option.value === text()) ?? -1)}
              onChange={(event) => props.setValue(field().options?.[Number(event.currentTarget.value)]?.value)}
            >
              <option value="-1">{language.t("provider.connect.select.placeholder")}</option>
              <For each={field().options}>
                {(option, index) => <option value={String(index())}>{option.label}</option>}
              </For>
            </select>
          )}
        </Match>
        <Match when={true}>
          <TextInput
            class="!w-full"
            aria-label={props.field.title ?? props.field.key}
            aria-required={required()}
            aria-describedby={description()}
            invalid={!!props.issue}
            autocomplete="off"
            spellcheck={false}
            inputmode={props.field.type === "number" || props.field.type === "integer" ? "decimal" : undefined}
            placeholder={props.field.type === "string" ? props.field.placeholder : undefined}
            value={text()}
            onInput={(event) => props.setValue(event.currentTarget.value || undefined)}
          />
          <Show when={props.field.type === "string" && props.field.options}>
            {(options) => (
              <div class="flex flex-wrap gap-1">
                <For each={options()}>
                  {(option) => (
                    <Button
                      type="button"
                      variant="neutral"
                      aria-pressed={text() === option.value}
                      onClick={() => props.setValue(option.value)}
                    >
                      {option.label}
                    </Button>
                  )}
                </For>
              </div>
            )}
          </Show>
        </Match>
      </Switch>
      <Show when={props.issue}>
        {(issue) => (
          <p id={`${id}-error`} role="alert" class="text-v2-state-fg-danger">
            {language.t(`provider.connect.field.${issue()}`, { limit: fieldLimit(props.field, issue()) ?? "" })}
          </p>
        )}
      </Show>
    </fieldset>
  )
}
