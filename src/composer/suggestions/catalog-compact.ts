import type { AgentInfo, CommandInfo, SessionInfo, SkillInfo } from "@opencode/client/promise"
import { Skill } from "@opencode/schema/skill"
import { sameDirectory } from "@opencode/util/path"
import { parseSessionMention } from "@opencode/util/session-mention"
import { compareSessionTime, recentSessionDescription } from "@/home/sessions/records"
import { sessionLabel } from "@/session/title"
import { fileUrl } from "@/workspaces/files/path"
import { rankSessionTitle, sessionQueryID } from "../session-match"
import type { ComposerSuggestion } from "../types"

// Catalog projection is independent of editor state and location-resource loading.
// Local actions and server commands use the same suggestion shape, with local triggers taking precedence.
export function commandSuggestion(command: {
  id: string
  trigger: string
  title: string
  description?: string
}): ComposerSuggestion {
  return {
    id: command.id,
    kind: "command",
    label: `/${command.trigger}`,
    trigger: command.trigger,
    title: command.title,
    description: command.description,
  }
}

export function commandSuggestions(commands: readonly CommandInfo[], local: readonly ComposerSuggestion[]) {
  const triggers = new Set(local.map((item) => item.trigger))
  return [
    ...local,
    ...commands
      .filter((command) => !triggers.has(command.name))
      .map((command) =>
        commandSuggestion({
          id: `custom.${command.name}`,
          trigger: command.name,
          title: command.name,
          description: command.description,
        }),
      ),
  ]
}

type SkillSuggestion = Pick<SkillInfo, "id" | "name" | "description">

export function slashSkills(skills: readonly SkillSuggestion[]): ComposerSuggestion[] {
  return contextSuggestions(skills, []).map((item, index) => ({
    ...item,
    label: `/${skills[index].id}`,
    trigger: skills[index].id,
    title: skills[index].name,
  }))
}

export function contextSuggestions(
  skills: readonly SkillSuggestion[],
  agents: readonly AgentInfo[],
): ComposerSuggestion[] {
  return [
    ...skills.map((skill) => ({
      id: `skill:${skill.id}`,
      kind: "skill" as const,
      label: `@${skill.id}`,
      description: skill.description,
      mention: {
        type: "skill" as const,
        id: Skill.ID.make(skill.id),
        name: Skill.Name.make(skill.name),
        content: `@${skill.id}`,
        start: 0,
        end: 0,
      },
    })),
    ...agents
      .filter((agent) => !agent.hidden && agent.mode !== "primary")
      .map((agent) => ({
        id: `agent:${agent.name}`,
        kind: "agent" as const,
        label: `@${agent.name}`,
        description: agent.description,
        mention: { type: "agent" as const, name: agent.name, content: `@${agent.name}`, start: 0, end: 0 },
      })),
  ]
}

export function fileSuggestions(paths: readonly string[], directory: string): ComposerSuggestion[] {
  return paths.map((path) => ({
    id: `file:${path}`,
    kind: "file",
    label: path,
    path,
    // Pin the original directory so the single draft and cross-session history keep the selected file.
    mention: { type: "file", path, url: fileUrl(directory, path), content: `@${path}`, start: 0, end: 0 },
  }))
}

const SESSION_SUGGESTION_LIMIT = 5

export function sessionSuggestions(
  query: string,
  sessions: readonly SessionInfo[],
  scope: { directory: string; sessionID?: string; locale: string },
): ComposerSuggestion[] {
  const exact = sessionQueryID(query)
  const seen = new Set<string>()
  return sessions
    .flatMap((session) => {
      const id = session.id
      // A freshly looked-up session takes precedence over any older directory snapshot.
      if (seen.has(id)) return []
      seen.add(id)
      if (
        id === scope.sessionID ||
        session.parentID ||
        session.time.archived !== undefined ||
        !sameDirectory(scope.directory, session.location.directory) ||
        parseSessionMention(id)?.id !== id
      )
        return []
      const label = sessionLabel(session).trim() || id
      const rank = id === exact ? -1 : rankSessionTitle(label, query)
      return rank === undefined ? [] : [{ session, label, rank }]
    })
    .sort((a, b) => a.rank - b.rank || compareSessionTime(a.session, b.session))
    .slice(0, SESSION_SUGGESTION_LIMIT)
    .map(({ session, label }) => ({
      id: `session:${session.id}`,
      kind: "session",
      label,
      description: recentSessionDescription(session, scope.locale),
      mention: { type: "session", id: session.id, content: `@${label}`, start: 0, end: 0 },
    }))
}
