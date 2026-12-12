import { For, Show, createMemo, createSignal, createUniqueId, onMount } from "solid-js"
import { DockPrompt } from "@opencode/session-ui/dock-prompt"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { questionKey, isQuestionBackKey } from "../session/requests/question-keys"
import { usesMacShortcuts } from "../runtime/platform/keyboard"
import type { QuestionDraft } from "../session/requests/question-drafts"
import { answerFields, type Field, InvalidNumber } from "./decision-fields"
import { McpTargetDetails } from "./mcp-target"
import { useLanguage } from "../runtime/i18n/language"
import { PermissionPrompt } from "../session/requests/permission-prompt"
import type { Decision, Resolution } from "./chat"

export function DecisionDock(props: {
  decision: Decision
  draft?: QuestionDraft
  sending: boolean
  reply: (response: Resolution) => void
}) {
  const language = useLanguage()
  const d = () => props.decision
  const fields = createMemo(() => (d().fields ?? []) as unknown as Field[])
  const options = () => d().options ?? []
  const resources = createMemo(() => {
    const input = d().tool_input ?? {}
    if (d().mcp || d().tool !== "bash" || typeof input.command !== "string") return [JSON.stringify(input, null, 2)]
    const { command, workdir, ...rest } = input
    const lines = [command]
    if (typeof workdir === "string") lines.push(language.t("nexus.workdir", { directory: workdir }))
    if (Object.keys(rest).length) lines.push(JSON.stringify(rest, null, 2))
    return lines
  })
  const [error, setError] = createSignal<InvalidNumber>()
  let form!: HTMLFormElement
  const [collapsed, setCollapsed] = createSignal(false)
  const formID = createUniqueId()
  const toggleLabel = () => language.t(collapsed() ? "session.question.restore" : "session.question.minimize")
  onMount(() => {
    for (const control of form?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      "input, textarea, select",
    ) ?? [])
      props.draft?.restore(control)
  })
  function save(event: Event) {
    const control = event.target
    if (
      control instanceof HTMLSelectElement ||
      control instanceof HTMLTextAreaElement ||
      control instanceof HTMLInputElement
    ) {
      const name = error()?.field.name
      if (name && (control.name === "value:" + name || control.name === "include:" + name)) setError(undefined)
      props.draft?.save(control)
    }
  }
  function submit() {
    if (props.sending || collapsed() || !form.reportValidity()) return
    const data = new FormData(form)
    if (!fields().length) {
      const answer = data.getAll("reply").map(String).join("\n")
      if (!answer.trim()) return form.querySelector("textarea")?.focus()

      return props.reply({ action: "answer", answer })
    }
    try {
      props.reply({ action: "answer", answer: answerFields(fields(), data) })
    } catch (err) {
      if (!(err instanceof InvalidNumber)) throw err
      setError(err)
      const input = form.elements.namedItem("value:" + err.field.name)
      if (input instanceof HTMLInputElement) input.focus()
    }
  }
  return (
    <div
      tabindex={0}
      role="group"
      aria-label={d().prompt || language.t("chat.requestsHeld")}
      onKeyDown={(event) => {
        if (props.sending || event.isComposing || event.keyCode === 229 || event.repeat || event.defaultPrevented)
          return
        if (d().kind === "ask" && !collapsed()) {
          const target = event.target
          const select =
            target instanceof HTMLSelectElement
              ? target
              : target === event.currentTarget && !fields().length
                ? form.querySelector("select")
                : null
          const choices = select ? [...select.options].filter((option) => !option.hasAttribute("data-placeholder")) : []
          const intent = questionKey(event, {
            zone: select ? "options" : "input",
            editing: false,
            choiceCount: choices.length,
          })
          if (intent?.type === "pick" && select) {
            event.preventDefault()
            const option = choices[intent.index]
            option.selected = select.multiple ? !option.selected : true
            select.focus()
            props.draft?.save(select)
            return
          }
          if (intent?.type === "advance") {
            event.preventDefault()
            return submit()
          }
          if (isQuestionBackKey(event, usesMacShortcuts())) {
            const controls = [...form.querySelectorAll<HTMLElement>('[name^="value:"]:enabled')]
            const previous = controls[controls.indexOf(target as HTMLElement) - 1]
            if (previous) {
              event.preventDefault()
              previous.focus()
            }
          }
        }
        if (
          d().kind === "approval" &&
          event.target === event.currentTarget &&
          (event.key === "Escape" || event.key === "Enter")
        ) {
          event.preventDefault()
          props.reply({ action: event.key === "Escape" ? "deny" : "approve" })
        } else if (
          d().kind === "ask" &&
          !fields().length &&
          event.key === "Enter" &&
          !event.shiftKey &&
          event.target instanceof HTMLTextAreaElement
        ) {
          event.preventDefault()
          submit()
        }
      }}
    >
      <Show
        when={d().kind === "ask"}
        fallback={
          <PermissionPrompt
            title={d().tool || language.t("notification.permission.title")}
            description={
              (d().mcp || d().target || d().effect_profile) && (
                <>
                  <Show when={d().mcp}>{(target) => <McpTargetDetails target={target()} />}</Show>
                  <Show when={d().target || d().effect_profile}>
                    <dl class="grid gap-2">
                      <For
                        each={[
                          { label: language.t("nexus.executionTarget"), value: d().target },
                          { label: language.t("nexus.effectProfile"), value: d().effect_profile },
                        ]}
                      >
                        {(entry) => (
                          <Show when={entry.value}>
                            {(value) => (
                              <div>
                                <dt>{entry.label}</dt>
                                <dd>
                                  <pre class="max-h-48 overflow-auto whitespace-pre-wrap break-all">
                                    {JSON.stringify(value(), null, 2)}
                                  </pre>
                                </dd>
                              </div>
                            )}
                          </Show>
                        )}
                      </For>
                    </dl>
                  </Show>
                </>
              )
            }
            resources={resources()}
            allowAlways={!!d().siteGrant}
            alwaysLabel={language.t("chat.site", { site: d().siteGrant ?? "" })}
            responding={props.sending}
            onDecide={(choice) =>
              props.reply({ action: choice === "reject" ? "deny" : choice === "always" ? "site" : "approve" })
            }
          />
        }
      >
        <DockPrompt
          kind="question"
          header={
            <div data-slot="question-header-top">
              <strong>{d().prompt || language.t("nexus.question")}</strong>
              <IconButton
                data-slot="question-toggle"
                variant="ghost"
                size="small"
                icon={<Icon name="chevron-down" size="small" classList={{ "rotate-180": !collapsed() }} />}
                aria-expanded={!collapsed()}
                aria-controls={formID}
                aria-label={toggleLabel()}
                title={toggleLabel()}
                disabled={props.sending}
                onClick={() => setCollapsed((value) => !value)}
              />
            </div>
          }
          footer={
            <Button disabled={props.sending} onClick={submit}>
              {language.t("nexus.sendAnswer")}
            </Button>
          }
        >
          <form
            ref={form}
            id={formID}
            hidden={collapsed()}
            onInput={save}
            onChange={save}
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
            class="overflow-auto max-h-72"
          >
            <fieldset disabled={props.sending} class="grid gap-3">
              <For each={fields()}>
                {(field) => {
                  const name = "value:" + field.name
                  const [included, setIncluded] = createSignal(props.draft?.included(field.name) ?? false)
                  return (
                    <div>
                      <Show when={!field.required}>
                        <label>
                          <input
                            name={"include:" + field.name}
                            type="checkbox"
                            checked={included()}
                            onChange={(e) => setIncluded(e.currentTarget.checked)}
                          />{" "}
                          {language.t("nexus.include", { field: field.label })}
                        </label>
                      </Show>
                      <fieldset disabled={!field.required && !included()}>
                        <label>
                          {field.label}
                          <Show
                            when={["boolean", "choice", "multichoice"].includes(field.type)}
                            fallback={
                              <Show
                                when={field.type === "string"}
                                fallback={
                                  <input
                                    class="border rounded px-2"
                                    name={name}
                                    type="text"
                                    inputmode="decimal"
                                    autocomplete="off"
                                    aria-invalid={error()?.field.name === field.name}
                                    required
                                  />
                                }
                              >
                                <textarea class="border rounded px-2" name={name} rows={2} />
                              </Show>
                            }
                          >
                            <Show
                              when={field.type === "multichoice"}
                              fallback={
                                <select name={name} required>
                                  <option value="" data-placeholder>
                                    {language.t("nexus.choose")}
                                  </option>
                                  <For each={field.type === "boolean" ? ["true", "false"] : field.options}>
                                    {(value) => (
                                      <option value={value}>
                                        {field.type === "boolean"
                                          ? language.t(value === "true" ? "nexus.yes" : "nexus.no")
                                          : value}
                                      </option>
                                    )}
                                  </For>
                                </select>
                              }
                            >
                              <select name={name} multiple>
                                <For each={field.options}>{(value) => <option value={value}>{value}</option>}</For>
                              </select>
                            </Show>
                          </Show>
                        </label>
                      </fieldset>
                    </div>
                  )
                }}
              </For>
              <Show when={!fields().length}>
                <Show
                  when={options().length}
                  fallback={<textarea name="reply" required aria-label={language.t("nexus.answer")} />}
                >
                  <select name="reply" required multiple={!!d().multi} aria-label={language.t("nexus.answer")}>
                    <For each={options()}>{(value) => <option>{value}</option>}</For>
                  </select>
                </Show>
              </Show>
            </fieldset>
            <Show when={error()}>{(issue) => <span role="alert">{issue().message}</span>}</Show>
          </form>
        </DockPrompt>
      </Show>
    </div>
  )
}
