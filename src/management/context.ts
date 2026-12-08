import { createContext } from "solid-js"
import type { ConversationDock } from "./dock"
import type { ModuleHost } from "./modules"

export const ModuleContext = createContext<{
  host: ModuleHost
  dock: ConversationDock
  terminal(target: { run: string; task: string }): void
}>()
