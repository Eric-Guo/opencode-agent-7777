import { createUniqueId, Show, type JSX } from "solid-js"
import { SettingsList } from "./list"

export function SettingsPanelHeader(props: { title: JSX.Element; description?: JSX.Element; children?: JSX.Element }) {
  return (
    <header class="nexus-panel-header">
      <div>
        <h2>{props.title}</h2>
        <Show when={props.description}>{(description) => <p>{description()}</p>}</Show>
      </div>
      {props.children}
    </header>
  )
}

export function SettingsSection(props: { title: JSX.Element; actions?: JSX.Element; children: JSX.Element }) {
  const id = createUniqueId()
  return (
    <section class="nexus-settings-section" aria-labelledby={id}>
      <header>
        <h3 id={id}>{props.title}</h3>
        {props.actions}
      </header>
      <SettingsList>{props.children}</SettingsList>
    </section>
  )
}
