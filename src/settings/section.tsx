import { children, createUniqueId, onCleanup, onMount, Show, type JSX } from "solid-js"
import { SettingsList } from "./list"

export function SettingsPanelHeader(props: {
  title: JSX.Element
  description?: JSX.Element
  toolbar?: JSX.Element
  sticky?: boolean
  children?: JSX.Element
}) {
  const actions = children(() => props.children)
  const toolbar = children(() => props.toolbar)
  let header!: HTMLElement

  onMount(() => {
    const panel = header.parentElement
    if (!panel || props.sticky === false || !header.closest(".nexus-settings-content")) return

    // Keep focused controls below the header as its actions and toolbar wrap.
    const measure = () => panel.style.setProperty("--nexus-panel-header-height", `${header.offsetHeight}px`)
    const observer = new ResizeObserver(measure)
    measure()
    observer.observe(header)
    onCleanup(() => {
      observer.disconnect()
      panel.style.removeProperty("--nexus-panel-header-height")
    })
  })

  return (
    <header ref={header} class="nexus-panel-header" data-sticky={props.sticky === false ? undefined : ""}>
      <div class="nexus-panel-heading">
        <div>
          <h2>{props.title}</h2>
          <Show when={props.description}>{(description) => <p>{description()}</p>}</Show>
        </div>
        <Show when={actions()}>{(content) => <div class="nexus-panel-actions">{content()}</div>}</Show>
      </div>
      <Show when={toolbar()}>{(content) => <div class="nexus-panel-toolbar">{content()}</div>}</Show>
    </header>
  )
}

export function SettingsSection(props: {
  title: JSX.Element
  actions?: JSX.Element
  variant?: "catalog"
  children: JSX.Element
}) {
  const id = createUniqueId()
  return (
    <section class="nexus-settings-section" aria-labelledby={id}>
      <header>
        <h3 id={id}>{props.title}</h3>
        {props.actions}
      </header>
      <SettingsList variant={props.variant}>{props.children}</SettingsList>
    </section>
  )
}
