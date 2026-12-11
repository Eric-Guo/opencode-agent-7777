import { children, Show, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"
import "./settings.css"

export interface SettingsRowProps {
  as?: "div" | "article"
  icon?: JSX.Element
  title: JSX.Element
  description?: JSX.Element
  children?: JSX.Element
}

export function SettingsRow(props: SettingsRowProps) {
  const icon = children(() => props.icon)
  const control = children(() => props.children)

  return (
    <Dynamic component={props.as ?? "div"} data-component="settings-row">
      <div data-slot="settings-row-copy">
        <Show when={icon()}>
          {(content) => (
            <span data-slot="settings-row-icon" aria-hidden="true">
              {content()}
            </span>
          )}
        </Show>
        <div data-slot="settings-row-title">{props.title}</div>
        <Show when={props.description}>
          <div data-slot="settings-row-description">{props.description}</div>
        </Show>
      </div>
      <Show when={control()}>{(content) => <div data-slot="settings-row-control">{content()}</div>}</Show>
    </Dynamic>
  )
}
