import { OpenCodeLogo } from "@opencode/ui/opencode-logo"
import { hasProviderIcon, ProviderIcon } from "@opencode/ui/provider-icon"
import { Match, Switch } from "solid-js"
import customManagedProvider from "./custom-managed-provider.svg"

export function ProviderModelIcon(props: { provider: { id: string; canonical?: string }; class?: string }) {
  const icon = () =>
    [
      props.provider.canonical,
      props.provider.canonical?.replace(/-token-plan$/, ""),
      props.provider.id.replace(/^console-/, ""),
    ].find((id) => id && id !== "synthetic" && hasProviderIcon(id))

  return (
    <Switch>
      <Match when={props.provider.id === "opencode"}>
        <OpenCodeLogo class={`size-4 ${props.class ?? ""}`} />
      </Match>
      <Match when={icon()} keyed>
        {(id) => <ProviderIcon id={id} width={16} height={16} class={props.class} />}
      </Match>
      <Match when={true}>
        <img
          data-component="custom-managed-provider-icon"
          src={customManagedProvider}
          alt=""
          class={`size-4 ${props.class ?? ""}`}
        />
      </Match>
    </Switch>
  )
}
