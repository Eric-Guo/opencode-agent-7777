import type { OpenCode, OpenCodeClient } from "@opencode/client/promise"
import { bounded } from "./operation"

// createData's sync API has no per-observer cancellation. Bound its underlying API reads
// by the data owner's lifetime so its pending entry always settles and can be retried.
export function boundedReadClient(client: OpenCodeClient, owner: AbortSignal): OpenCodeClient {
  const wrap = <T extends object>(group: T, name: keyof T): T => {
    if (!group) return group
    const method = group[name] as (input: unknown, options?: OpenCode.RequestOptions) => Promise<unknown>
    return {
      ...group,
      async [name](input: unknown, options?: OpenCode.RequestOptions) {
        const lifetime = options?.signal ? AbortSignal.any([owner, options.signal]) : owner
        const value = await bounded((signal) => method(input, { ...options, signal }), { signal: lifetime })
        // Disposal can run between decoding the response and releasing it to the shared cache.
        lifetime.throwIfAborted()
        return value
      },
    }
  }
  return {
    ...client,
    session: {
      ...client.session,
      get: wrap(client.session, "get").get,
      inbox: wrap(client.session.inbox, "list"),
      message: wrap(client.session.message, "get"),
    },
    message: wrap(client.message, "list"),
    model: wrap(client.model, "list"),
    provider: wrap(client.provider, "list"),
    agent: wrap(client.agent, "list"),
    integration: wrap(client.integration, "list"),
    command: wrap(client.command, "list"),
    skill: wrap(client.skill, "list"),
  }
}
