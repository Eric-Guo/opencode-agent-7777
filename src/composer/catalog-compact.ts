import type { Data } from "@opencode/client/solid"
import type { AgentInfo, CommandInfo, SkillInfo } from "@opencode/client/promise"
import { createMemo, createResource, createSignal, onCleanup, untrack } from "solid-js"

type CatalogStatus = "loading" | "ready" | "failed"
export type CatalogState = {
  commands: CommandInfo[]
  skills: (SkillInfo | Pick<SkillInfo, "id" | "name" | "description">)[]
  agents: AgentInfo[]
  commandStatus: CatalogStatus
  skillStatus: CatalogStatus
  agentStatus: CatalogStatus
}
type ComposerCatalog = {
  state: CatalogState
  load: (data: Data, directory: string) => Promise<void>
  clear: () => void
}

// Shared location resources own catalog contents. Only editor loading/error state is local.
export function createComposerCatalog(
  scopedSkills?: (directory: string) => Promise<CatalogState["skills"]>,
): ComposerCatalog {
  const [source, setSource] = createSignal<{ data: Data; directory: string }>()
  const reads = createMemo(() => {
    const active = source()
    if (!active) return
    const read = <T>(complete: Promise<T>) => {
      const [resource] = createResource(() => complete)
      return {
        complete,
        resource,
        // Read state only: catalog loading must never suspend the composer or throw into its boundary.
        status: (): CatalogStatus =>
          resource.state === "errored" ? "failed" : resource.state === "ready" ? "ready" : "loading",
      }
    }
    // Rune permits local commands only. Never request a general command or
    // skill inventory and never put the scoped projection into a shared cache.
    const location = { directory: active.directory }
    const data = active.data.location
    return {
      command: scopedSkills ? undefined : read(data.command.sync(location)),
      skill: scopedSkills
        ? read(scopedSkills(active.directory))
        : read(data.skill.sync(location).then(() => undefined)),
      agent: read(data.agent.sync(location)),
    }
  })
  const clear = () => {
    setSource(undefined)
  }
  onCleanup(clear)
  const list = <K extends "command" | "skill" | "agent">(key: K) => {
    const active = source()
    return active?.data.location[key].list({ directory: active.directory })
  }
  const state: CatalogState = {
    get commands() {
      if (scopedSkills) return []
      return (list("command") ?? []) as CommandInfo[]
    },
    get skills() {
      if (scopedSkills) {
        const skill = reads()?.skill
        return skill?.status() === "ready" ? (skill.resource() ?? []) : []
      }
      return (list("skill") ?? []) as SkillInfo[]
    },
    get agents() {
      return (list("agent") ?? []) as AgentInfo[]
    },
    get commandStatus() {
      if (scopedSkills) return "ready"
      return reads()?.command?.status() ?? "loading"
    },
    get skillStatus() {
      return reads()?.skill.status() ?? "loading"
    },
    get agentStatus() {
      return reads()?.agent.status() ?? "loading"
    },
  }
  const load = async (data: Data, directory: string) => {
    // A new owner disposes the previous resource observations, even for a repeat load of the same directory.
    // The shared client's reads continue for other consumers; this adapter never cancels or copies their cache.
    setSource({ data, directory })
    const current = untrack(reads)
    if (current) await Promise.allSettled(Object.values(current).map((read) => read?.complete))
  }
  return { state, load, clear }
}
