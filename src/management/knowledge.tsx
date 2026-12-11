import { For, Show, Switch, Match, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { SegmentedControl, SegmentedControlItem } from "@opencode/ui/segmented-control"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { useDialog } from "@opencode/ui/context/dialog"
import { Markdown } from "@opencode/session-ui/markdown"
import type { MemoryCollection, MemoryDocument } from "@cybros/agent"
import type { NexusCommand } from "@opencode/protocol/nexus-command"
import type { ManagementClient } from "./client"
import { FieldRow, TextField } from "./fields"
import { SettingsPanelHeader, SettingsSection } from "@/settings/section"
import { SettingsRow } from "@/settings/row"
import { PickerSearchField } from "@/shell/commands/picker-search-field"
import { filterMemory, groupMemory, memoryGroups, memoryPathError, skillNameError } from "./knowledge-model"

type Operation = Extract<typeof NexusCommand.Type, { action: "application.operation" }>["operation"]

const operation = <T,>(c: ManagementClient, input: Operation) =>
  c.command<T>({ action: "application.operation", operation: input })

export function Knowledge(props: { client: ManagementClient; selected?: string; select(id: string): void }) {
  const mode = () => (props.selected === "skills" ? "skills" : "memory")

  return (
    <section>
      <SettingsPanelHeader
        title="Knowledge"
        description="Byte-stable memory pages and human-governed reusable skills for this workspace."
        toolbar={
          <SegmentedControl
            class="segmented-control-v2--fit-content"
            value={mode()}
            aria-label="Knowledge view"
            onChange={(value) => value && props.select(value)}
          >
            <SegmentedControlItem value="memory">Memory Wiki</SegmentedControlItem>
            <SegmentedControlItem value="skills">Skills</SegmentedControlItem>
          </SegmentedControl>
        }
      />
      <Switch>
        <Match when={mode() === "skills"}>
          <SkillsPanel client={props.client} />
        </Match>
        <Match when={mode() === "memory"}>
          <MemoryWiki client={props.client} />
        </Match>
      </Switch>
      <SettingsSection title="Personal Soul">
        <p>Your account-wide standing instructions are edited in Settings under Persona.</p>
      </SettingsSection>
    </section>
  )
}

function MemoryWiki(props: { client: ManagementClient }) {
  const c = props.client
  const dialog = useDialog()

  const [s, set] = createStore({
    collections: [] as MemoryCollection[],
    collection: "",
    conversation: "",
    rows: [] as MemoryDocument[],
    query: "",
    scope: "all",
    path: "",
    doc: null as MemoryDocument | null,
    draft: "",
    editing: false,
    removing: false,
  })

  const groups = () => groupMemory(filterMemory(s.rows, s.scope, s.query))

  const bound = () => ({ workspace: c.workspace(), conversation: s.conversation })

  const read = async (path: string) => {
    const collection = s.collection
    set({ path, doc: null, editing: false, removing: false })
    const doc = await c.command<MemoryDocument>(
      collection
        ? { action: "memory.read", collection, path }
        : { action: "memory.conversation.read", ...bound(), path },
    )

    if (s.collection !== collection || s.path !== path) return
    set({ doc, draft: doc.content ?? "" })
  }

  const list = async () => {
    const collection = s.collection
    const rows = await c.command<MemoryDocument[]>(
      collection ? { action: "memory.list", collection } : { action: "memory.conversation.list", ...bound() },
    )

    if (collection === s.collection) set("rows", rows)
    return rows
  }

  const refresh = async () => {
    const [desk, page] = await Promise.all([
      operation<{ conversation: { public_id: string } }>(c, { action: "personal_desk" }),
      c.command<{ items: MemoryCollection[] }>({ action: "memory.collections" }),
    ])
    const collections = page.items.filter((row) => row.scope === "workspace" && !row.archived_at)
    set("collections", collections)

    if (!s.conversation || (!s.editing && !s.removing)) set("conversation", desk.conversation.public_id)

    if (s.collection && !collections.some((row) => row.public_id === s.collection))
      set({ collection: "", path: "", doc: null, editing: false, removing: false })

    const rows = await list()
    // Refreshing the index leaves the reviewed revision and its draft in place.
    if (s.editing || s.removing) return
    if (s.path && rows.some((row) => row.path === s.path)) return read(s.path)
    if (rows[0]) return read(rows[0].path)
    set({ path: "", doc: null })
  }

  onMount(() => void c.perform(refresh))

  const selectCollection = (collection: string) =>
    void c.perform(async () => {
      set({ collection, path: "", doc: null, draft: "", editing: false, removing: false })
      const rows = await list()
      if (rows[0]) await read(rows[0].path)
    })

  const save = () =>
    void c.perform(async () => {
      const doc = s.doc
      if (!doc) return
      const change = {
        collection: doc.collection_public_id,
        path: doc.path,
        content: s.draft,
        id: doc.public_id,
        version: doc.lock_version,
      }
      const saved = await c.command<MemoryDocument>(
        s.collection
          ? { action: "memory.write", ...change }
          : { action: "memory.conversation.write", ...bound(), ...change },
      )
      c.notice("Saved " + doc.path + ".")
      set({ doc: saved, draft: saved.content ?? "", editing: false })
      await list()
    })

  const remove = () =>
    void c.perform(async () => {
      const doc = s.doc
      if (!doc) return
      const reviewed = {
        collection: doc.collection_public_id,
        path: doc.path,
        id: doc.public_id,
        version: doc.lock_version,
      }

      await c.command(
        s.collection
          ? { action: "memory.delete", ...reviewed }
          : { action: "memory.conversation.delete", ...bound(), ...reviewed },
      )
      c.notice("Deleted " + doc.path + ".")
      set({ path: "", doc: null, draft: "", editing: false, removing: false })
      const rows = await list()
      if (rows[0]) await read(rows[0].path)
    })

  return (
    <>
      <div class="nexus-actions">
        <FieldRow label="Collection">
          <select
            value={s.collection}
            disabled={!s.conversation || c.state.busy}
            onChange={(e) => selectCollection(e.currentTarget.value)}
          >
            <option value="" selected={!s.collection}>
              Personal Desk memory
            </option>
            <For each={s.collections}>
              {(row) => (
                <option value={row.public_id} selected={row.public_id === s.collection}>
                  {row.name || row.public_id}
                </option>
              )}
            </For>
          </select>
        </FieldRow>
        <Button
          disabled={c.state.busy || !s.conversation}
          onClick={() =>
            dialog.show(() => (
              <NewMemoryPage
                client={c}
                collection={s.collection}
                workspace={c.workspace()}
                conversation={s.conversation}
                close={() => dialog.close()}
                created={async (path) => {
                  await list()
                  await read(path)
                }}
              />
            ))
          }
        >
          New page
        </Button>
        <Button disabled={c.state.busy} onClick={() => void c.perform(refresh)}>
          Refresh
        </Button>
      </div>
      <div class="nexus-actions">
        <PickerSearchField
          type="search"
          leadingIcon={<Icon name="magnifying-glass" />}
          aria-label="Filter memory paths"
          placeholder="Filter memory paths…"
          value={s.query}
          onQuery={(value) => set("query", value)}
        />
        <For each={["all", ...memoryGroups] as const}>
          {(scope) => (
            <Button size="small" aria-pressed={s.scope === scope} onClick={() => set("scope", scope)}>
              {scope === "all" ? "All" : scope + "/"}
            </Button>
          )}
        </For>
      </div>
      <Show when={s.conversation && !s.rows.length}>
        <p>No memory pages yet. As you talk on the Personal Desk, durable notes appear here.</p>
      </Show>
      <For each={groups()}>
        {(group) => (
          <SettingsSection title={`${group.folder}/`} variant="catalog">
            <For each={group.items}>
              {(row) => (
                <SettingsRow
                  title={
                    <Button
                      variant="ghost"
                      flush="start"
                      aria-pressed={row.path === s.path}
                      onClick={() => void c.perform(() => read(row.path))}
                    >
                      {row.path}
                    </Button>
                  }
                >
                  <small>{row.bytesize}B</small>
                </SettingsRow>
              )}
            </For>
          </SettingsSection>
        )}
      </For>
      <Show when={s.doc} keyed>
        {(doc) => (
          <div class="nexus-card">
            <h3>{doc.path}</h3>
            <p>
              <small>{doc.bytesize} bytes</small>
            </p>
            <div class="nexus-actions">
              <Button onClick={() => set({ editing: !s.editing, removing: false })}>
                {s.editing ? "Preview" : "Edit"}
              </Button>
              <Show when={s.editing}>
                <Button disabled={c.state.busy} onClick={save}>
                  Save changes
                </Button>
              </Show>
              <Show
                when={s.removing}
                fallback={
                  <Button size="small" onClick={() => set("removing", true)}>
                    Delete
                  </Button>
                }
              >
                <Button size="small" disabled={c.state.busy} onClick={remove}>
                  Confirm delete
                </Button>
                <Button size="small" onClick={() => set("removing", false)}>
                  Cancel
                </Button>
              </Show>
            </div>
            <Show when={s.editing} fallback={<Markdown text={s.draft} />}>
              <textarea
                aria-label="Document content"
                rows={14}
                value={s.draft}
                onInput={(e) => set("draft", e.currentTarget.value)}
              />
            </Show>
          </div>
        )}
      </Show>
    </>
  )
}

function NewMemoryPage(props: {
  client: ManagementClient
  collection: string
  workspace: string
  conversation: string
  close(): void
  created(path: string): Promise<void>
}) {
  const c = props.client

  const [s, set] = createStore({ path: "speaker/", content: "# ", error: "" })

  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    const invalid = memoryPathError(s.path.trim())
    set("error", invalid)
    if (invalid) return
    void c.perform(async () => {
      const change = { path: s.path.trim(), content: s.content, id: null, version: null }

      await c.command(
        props.collection
          ? { action: "memory.write", collection: props.collection, ...change }
          : {
              action: "memory.conversation.write",
              workspace: props.workspace,
              conversation: props.conversation,
              collection: null,
              ...change,
            },
      )
      c.notice("Created " + s.path.trim() + ".")
      props.close()
      await props.created(s.path.trim())
    })
  }

  return (
    <Dialog>
      <DialogHeader>
        <DialogTitleGroup
          title="New memory page"
          description="Write a durable Markdown page under speaker/, agent/, conversation/ or workspace/."
        />
      </DialogHeader>
      <DialogBody>
        <form onSubmit={submit}>
          <Show when={s.error}>
            <p role="alert">{s.error}</p>
          </Show>
          <Show when={c.state.error}>
            <p role="alert">{c.state.error}</p>
          </Show>
          <TextField
            label="Logical path"
            required
            placeholder="speaker/profile.md or workspace/projects/alpha.md"
            value={s.path}
            onInput={(e) => set("path", e.currentTarget.value)}
          />
          <FieldRow label="Markdown content">
            <textarea required rows={8} value={s.content} onInput={(e) => set("content", e.currentTarget.value)} />
          </FieldRow>
          <div class="nexus-actions">
            <Button type="submit" disabled={c.state.busy}>
              Create page
            </Button>
            <Button type="button" onClick={props.close}>
              Cancel
            </Button>
          </div>
        </form>
      </DialogBody>
    </Dialog>
  )
}

type SkillScope = "agent" | "workspace"
type ReviewedSkill = { collection: string; id: string; version: number }
type SkillDraftSeed = { scope: SkillScope; name: string; description: string; content: string; reviewed: ReviewedSkill }

type SkillRow = MemoryDocument & { name: string; scope: "agent" | "workspace" }

type SkillDraft = {
  public_id: string
  revision: string
  name: string
  scope: string
  description: string
  content: string
  conversation_public_id?: string
  workspace_public_id?: string
  created_at: string
  updated_at: string
}

function SkillsPanel(props: { client: ManagementClient }) {
  const c = props.client
  const dialog = useDialog()

  const [s, set] = createStore({
    drafts: [] as SkillDraft[],
    published: [] as SkillRow[],
    project: [] as { name: string; description?: string }[],
    selected: null as { scope: SkillScope; name: string } | null,
    document: null as MemoryDocument | null,
    collections: {} as Partial<Record<SkillScope, MemoryCollection>>,
    body: "",
    removing: false,
  })

  const refresh = async () => {
    const [skills, drafts] = await Promise.all([
      operation<{
        agent?: (MemoryDocument & { name: string })[]
        workspace?: (MemoryDocument & { name: string })[]
        project?: { name: string; description?: string }[]
        collections?: Partial<Record<SkillScope, MemoryCollection>>
      }>(c, { action: "skills" }),
      operation<{ skill_drafts?: SkillDraft[] }>(c, { action: "skills.drafts" }),
    ])
    set({
      published: [
        ...(skills.agent ?? []).map((row) => ({ ...row, scope: "agent" as const })),
        ...(skills.workspace ?? []).map((row) => ({ ...row, scope: "workspace" as const })),
      ],
      project: skills.project ?? [],
      collections: skills.collections ?? {},
      drafts: (drafts.skill_drafts ?? []).filter(
        (draft) =>
          draft.scope === "agent" || (draft.scope === "workspace" && draft.workspace_public_id === c.workspace()),
      ),
    })
  }

  onMount(() => void c.perform(refresh))

  const inspect = async (scope: "agent" | "workspace", name: string) => {
    set({ selected: { scope, name }, document: null, body: "", removing: false })
    const doc = await operation<MemoryDocument | null>(c, { action: "skill.show", scope, name })
    if (s.selected?.scope !== scope || s.selected?.name !== name) return
    set({ document: doc, body: doc?.content ?? "" })
  }

  const approve = (draft: SkillDraft) =>
    void c.perform(async () => {
      await operation(c, {
        action: "skills.drafts.approve",
        public_id: draft.public_id,
        revision: draft.revision,
      })
      c.notice("Published /" + draft.name + ".")
      await refresh()
      await inspect(draft.scope === "workspace" ? "workspace" : "agent", draft.name)
    })

  const dismiss = (draft: SkillDraft) =>
    void c.perform(async () => {
      await operation(c, { action: "skills.drafts.dismiss", public_id: draft.public_id })
      c.notice("Dismissed draft " + draft.name + ".")
      await refresh()
    })

  const remove = () =>
    void c.perform(async () => {
      const selected = s.selected
      const doc = s.document

      if (!selected || !doc) return
      await operation(c, {
        action: "skill.remove",
        scope: selected.scope,
        name: selected.name,
        reviewed: { collection: doc.collection_public_id, id: doc.public_id, version: doc.lock_version },
      })
      c.notice("Removed /" + selected.name + ".")
      set({ selected: null, document: null, body: "", removing: false })
      await refresh()
    })

  const author = (seed?: SkillDraftSeed) =>
    dialog.show(() => (
      <AuthorSkill
        client={c}
        seed={seed}
        collections={s.collections}
        close={() => dialog.close()}
        saved={async (scope, name) => {
          await refresh()
          await inspect(scope, name)
        }}
      />
    ))

  return (
    <>
      <div class="nexus-actions">
        <Button onClick={() => author()}>Author skill</Button>
        <Button disabled={c.state.busy} onClick={() => void c.perform(refresh)}>
          Refresh
        </Button>
      </div>
      <Show when={s.drafts.length}>
        <SettingsSection title={<>Proposed skill drafts awaiting review ({s.drafts.length})</>}>
          <For each={s.drafts}>
            {(draft) => (
              <article class="nexus-card">
                <h3>/{draft.name}</h3>
                <p>
                  <small>{draft.scope === "agent" ? "Personal" : "Workspace"} skill</small>
                </p>
                <p>{draft.description}</p>
                <details>
                  <summary>Inspect skill instructions</summary>
                  <Markdown text={draft.content} />
                </details>
                <div class="nexus-actions">
                  <Button disabled={c.state.busy || !draft.revision} onClick={() => approve(draft)}>
                    Approve
                  </Button>
                  <Button disabled={c.state.busy} onClick={() => dismiss(draft)}>
                    Dismiss
                  </Button>
                </div>
              </article>
            )}
          </For>
        </SettingsSection>
      </Show>
      <h3>Published skills ({s.published.length})</h3>
      <Show when={!s.published.length}>
        <p>No published skills yet. Ask the agent to draft a reusable workflow, or author one above.</p>
      </Show>
      <For each={s.published}>
        {(row) => (
          <div class="nexus-actions">
            <Button
              size="small"
              aria-pressed={s.selected?.scope === row.scope && s.selected?.name === row.name}
              onClick={() => void c.perform(() => inspect(row.scope, row.name))}
            >
              /{row.name}
            </Button>
            <small>{row.scope === "agent" ? "Personal" : "Workspace"}</small>
            <Show when={row.description}>
              <small>{row.description}</small>
            </Show>
          </div>
        )}
      </For>
      <Show when={s.project.length}>
        <h3>Environment checkout skills</h3>
        <For each={s.project}>
          {(row) => (
            <p>
              /{row.name}
              <Show when={row.description}>
                <small> {row.description}</small>
              </Show>
            </p>
          )}
        </For>
      </Show>
      <Show when={s.selected} keyed>
        {(selected) => (
          <div class="nexus-card">
            <h3>/{selected.name}</h3>
            <p>
              <small>{selected.scope === "agent" ? "Personal skill" : "Workspace skill"}</small>
            </p>
            <div class="nexus-actions">
              <Button
                disabled={!s.document || c.state.busy}
                onClick={() => {
                  const doc = s.document
                  if (!doc) return

                  author({
                    scope: selected.scope,
                    name: selected.name,
                    description: doc.description ?? "",
                    content: s.body,
                    reviewed: { collection: doc.collection_public_id, id: doc.public_id, version: doc.lock_version },
                  })
                }}
              >
                Edit
              </Button>
              <Show
                when={s.removing}
                fallback={
                  <Button size="small" disabled={!s.document || c.state.busy} onClick={() => set("removing", true)}>
                    Remove
                  </Button>
                }
              >
                <Button size="small" disabled={c.state.busy} onClick={remove}>
                  Confirm remove
                </Button>
                <Button size="small" onClick={() => set("removing", false)}>
                  Cancel
                </Button>
              </Show>
            </div>
            <Markdown text={s.body} />
          </div>
        )}
      </Show>
    </>
  )
}

function AuthorSkill(props: {
  client: ManagementClient
  seed?: SkillDraftSeed
  collections: Partial<Record<SkillScope, MemoryCollection>>
  close(): void
  saved(scope: "agent" | "workspace", name: string): Promise<void>
}) {
  const c = props.client

  const [s, set] = createStore({
    scope: props.seed?.scope ?? ("agent" as "agent" | "workspace"),
    name: props.seed?.name ?? "",
    description: props.seed?.description ?? "",
    content: props.seed?.content ?? "",
    error: "",
  })

  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    const invalid = skillNameError(s.name.trim())
    const collection = props.collections[s.scope]?.public_id
    const reviewed = props.seed?.reviewed ?? (collection ? { collection, id: null, version: null } : undefined)

    set("error", invalid || (reviewed ? "" : "The skill collection is unavailable. Refresh the catalog."))
    if (invalid || !reviewed) return
    void c.perform(async () => {
      await operation(c, {
        action: "skill.push",
        scope: s.scope,
        name: s.name.trim(),
        description: s.description,
        content: s.content,
        reviewed,
      })
      c.notice("Saved /" + s.name.trim() + ".")
      props.close()
      await props.saved(s.scope, s.name.trim())
    })
  }

  return (
    <Dialog>
      <DialogHeader>
        <DialogTitleGroup
          title="Author or update skill"
          description="Publish reusable instructions into the Personal (agent) or Workspace skill catalog."
        />
      </DialogHeader>
      <DialogBody>
        <form onSubmit={submit}>
          <Show when={s.error}>
            <p role="alert">{s.error}</p>
          </Show>
          <Show when={c.state.error}>
            <p role="alert">{c.state.error}</p>
          </Show>
          <FieldRow label="Scope">
            <select
              value={s.scope}
              disabled={!!props.seed}
              onChange={(e) => set("scope", e.currentTarget.value as "agent" | "workspace")}
            >
              <option value="agent">Personal (agent)</option>
              <option value="workspace">Shared (workspace)</option>
            </select>
          </FieldRow>
          <TextField
            label="Skill slug"
            required
            placeholder="weekly-brief"
            disabled={!!props.seed}
            value={s.name}
            onInput={(e) => set("name", e.currentTarget.value)}
          />
          <TextField
            label="Short catalog description"
            required
            placeholder="When the agent should load and follow this skill"
            value={s.description}
            onInput={(e) => set("description", e.currentTarget.value)}
          />
          <FieldRow label="Markdown instructions">
            <textarea required rows={8} value={s.content} onInput={(e) => set("content", e.currentTarget.value)} />
          </FieldRow>
          <div class="nexus-actions">
            <Button type="submit" disabled={c.state.busy}>
              Publish skill
            </Button>
            <Button type="button" onClick={props.close}>
              Cancel
            </Button>
          </div>
        </form>
      </DialogBody>
    </Dialog>
  )
}
