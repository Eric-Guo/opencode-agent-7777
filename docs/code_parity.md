# Code Layout Parity Review

## Repository boundaries

PLM meeting is a worktree of the independent 7777 Git repository. Use `packages/thape-web/app` and `packages/desktop-electron` as design references only.
See [component ownership and reuse](../AGENTS.md#ui-component-ownership-and-reuse) for the rules on adding
or moving code and the [README parity review](../README.md#code-layout-parity-review) for detailed contracts.

The renderer currently uses these public OpenCode packages.

| Package | Shared responsibility |
| --- | --- |
| `@opencode/client` | Server APIs, data stores, catalogs, events and context usage |
| `@opencode/schema` | Session messages, skills and token totals |
| `@opencode/session-ui` | Timeline, Markdown, prompt shell, cards, message picker rows, review and context views |
| `@opencode/ui` | Controls, dialogs, navigation, scrolling, motion, translations and theme |
| `@opencode/util` | Paths, session references, titles, IDs, encoding and cancellation |
| `@opencode/gui-plugins` | Context usage ring |
| `@opencode/gui-plugins/microsoft-office/preview` | Office preview engines and bundled Word/PowerPoint Latin/CJK fonts |
| `@opencode/desktop-bridge` | Desktop bootstrap and renderer types |

## Shared and local boundaries

Paths are relative to [src/](../src/). Related files are grouped by directory.

### Runtime, synchronization and persistence

- [runtime/server/runtime.ts](../src/runtime/server/runtime.ts) owns one session activation, its subscriptions
  and pending reads. `data.ts` adapts the client's `createData` store. The caches in `runtime/server/global-sync/`
  reconcile HTTP receipts, inbox snapshots and streamed updates before publishing them together.
- `runtime/server/load-machine.ts` handles startup and session switches. `refresh-machine.ts` combines refreshes.
  A confirmed missing session opens its saved draft. A temporary lookup failure offers Retry and keeps the tab record.
- `runtime/server/request-queue-machine.ts` schedules eligible requests in arrival order. `request-queue.ts` handles
  fetch and cancellation. `read-client.ts` and `operation.ts` enforce deadlines through response decoding.
  `runtime/server/server-sync/` handles stream activity, reconnects and backoff separately from queued requests.
- [runtime/persistence/](../src/runtime/persistence/) owns synchronous storage, draft files and tab-specific keys.
  `runtime/server/persistence.ts` defines the model preference schemas. Readers preserve compatible legacy values.

### History, timeline and scrolling

- [session/timeline/controller-projection.ts](../src/session/timeline/controller-projection.ts) applies the revert
  boundary and counts user prompts and shell invocations. `runtime/server/global-sync/session-history.ts` uses
  that same projection to fetch older pages until the visible window is full or history runs out.
- `shell/routes/session-ui-provider.tsx` provides data and Markdown contexts, charts, workspace images and
  session references. [session/timeline/message-timeline.tsx](../src/session/timeline/message-timeline.tsx)
  connects session data, shell output and display preferences to `SessionTimeline` for the main view and
  read-only transcripts. Context inspection and export keep the original message text.
- `session/timeline/machine.ts` distinguishes reader input from layout changes. `interaction.ts` handles viewport
  measurements, nested scrolling and **Jump to latest**. The shared `createAutoScroll` hook owns pause and follow.
  [cursor.ts](../src/session/timeline/cursor.ts) locates prompt rows and applies the steps chosen by
  `cursor-machine.ts`. `navigation-keys.ts` limits shortcuts to the header and transcript, leaving other editors,
  nested controls and the embedding host in control of their keys.
- `session/timeline/search-bar.tsx` uses the shared text input and icon buttons for **Find in conversation**.
  `search-ranges.ts` searches rendered prompts and answers in the mounted nine-dialog window. Each transcript's
  `search-controller.ts` owns its highlights and focus. `search-machine.ts` keeps the active occurrence as
  streamed Markdown replaces text nodes. Find and Jump share the main viewport's scroll handling.
- `session/timeline/turn-diffs.ts` loads and caches changed files for finished turns while the preference is enabled.
  Shared rows render counts, patches and Retry. Disabling the preference or leaving the session cancels reads.

### Composer, suggestions and attachments

- [composer/prompt.ts](../src/composer/prompt.ts) and `composer/prompt-parts.ts` convert drafts and messages,
  preserving mention offsets, files and cards. `composer/editor/dom.ts` and `machine.ts` retain matching editor
  nodes during attachment updates so the caret and native undo history survive.
- `composer/suggestions/machine.ts` and `composer/editor/interaction.ts` coordinate shortcuts, shared typeahead,
  prompt recall and focus. The persisted draft owns the mode. `suggestion-popover.tsx` uses shared menu scrolling
  and previews history entries without replacing the draft.
- `composer/client-slash-command.ts` resolves server precedence and availability for suggestions and submission.
  `composer/commands.tsx` routes **/model** to the mounted model picker with its existing visibility rules.
  `composer/card-comment-machine.ts` scopes an edit to one draft and card key. `editor/card-comment.tsx`
  uses the shared popover and line comment editor for optional quote notes and required file comments.
- `composer/editor/mention-search.ts` runs independent file and session searches. A bare **@** uses recent sessions.
  The catalog offers up to five other unarchived root sessions in the directory. Submission uses the stored session ID.
- `composer/attachments/preparation.ts` ties paste and drop reads to the originating draft. Users can
  keep typing or cancel while Send waits. `runtime/persistence/drafts.ts` stores inline data and reads older drafts.
- `session/composer/todos.ts` selects the latest completed `todowrite` in the visible history. `region.tsx` checks
  the directory's `experimental.todo` setting for unfinished plans while the session works. `todo-pill.tsx`
  shows progress and a read-only task list with the shared popover and menu scroll controls.
- The PLM audio destination sends the original `File` through the public client's binary write. The server-info
  lookup and write share the draft's cancellation signal. A cancelled lookup cannot start a write, and a late
  write cannot insert a path into a replacement draft. Images, PDFs and text files stay inline.
- The PLM Add menu uses `shell/commands/menu-dismiss.ts` to preserve search focus when opening prompt history.

See [Composer History and Follow-ups](../README.md#composer-history-and-follow-ups) for editing and delivery shortcuts.

### Submission, queue and history actions

- `composer/machine.ts` and `composer/submit.ts` capture the send target. Either HTTP or a matching server event
  can confirm acceptance. History records the prompt once. `composer/retry.ts` reuses the request ID on explicit
  retry of an unchanged restored prompt. An uncertain result triggers reconciliation without an automatic resend.
- [session/composer/queue-machine.ts](../src/session/composer/queue-machine.ts) and `queue.ts` coordinate pending
  transcript actions and the queue panel. Queue Undo merges into the latest draft only after confirmed cancellation.
  Delete leaves the draft alone.
- `session/composer/queue-panel-machine.ts` maps pointer and keyboard moves to the order captured at pickup.
  `queue-edit.ts` replaces the affected suffix and checks delivery and inbox state after a partial failure.
  Cancelling an edit restores the previous draft.
- `session/revert.ts` and `session/fork.ts` share prompt reconstruction. The cache retains reverted messages for
  Redo. Fork protects intervening draft edits. Jump, prompt shortcuts, Fork, review and compaction eligibility use
  `session/session-domain.ts` to select delivered prompts within the visible window.
- `session/commands/session-commands.ts` connects **/new**, **/undo** and **/redo** to the header's controllers.
  `draft-confirmation.tsx` supplies the scoped replacement dialog for those commands and Fork. The commands
  recheck the session, draft and action availability after confirmation.
- `session/commands/compact.ts` guards manual compaction while Redo is available and tracks admission through
  `machine.ts`. The shared client owns the inbox receipt and uses the session's server model. `runtime/server/data.ts`
  bounds the request to the active session. An uncertain response triggers a refresh without a second write.

See [Undo and Redo](../README.md#undo-and-redo) and [Fork from here](../README.md#fork-from-here) for availability
and draft replacement rules.

### Requests and notifications

- [session/requests/](../src/session/requests/) uses the shared `DockPrompt` shell. `session-permission-dock.tsx`
  renders the three permission decisions. `session-question-dock.tsx` adapts form fields for `question-prompt.tsx`.
  `session-request-tree.ts` and `request-ancestry.ts` route descendant requests even when a parent is missing
  from Recent sessions. Session requests take priority over directory-wide forms.
- `list-machine.ts` and `reply-machine.ts` reconcile pending reads, events and replies by request and attempt.
  An older list cannot reopen a settled request or clear an active reply.
- `question-machine.ts` tracks picks and custom answers independently. `question-state.ts` and `question-keys.ts`
  handle focus, replies and shortcuts. `question-drafts.ts` restores unfinished answers after a session switch.
- `websearch-machine.ts` tracks consent and provider selection. `elicitation-controller.ts` retains MCP form edits.
  Its machine shares condition evaluation with provider sign-in through `runtime/server/form-conditions.ts`.
- `shell/notifications/` deduplicates permission alerts, tries desktop delivery first and checks that the request
  still belongs to the active session tree before sending a delayed notification.

### Session navigation, references and transfers

- [home/sessions/](../src/home/sessions/) combines title search, exact ID lookup and cursor pagination.
  The background list and picker share directory matching. Retry keeps the current query and rows.
- `session/header/session-options.tsx` shares actions between the header and recent rows. `session/commands/`
  owns rename, title regeneration, deletion and export. `message-picker.tsx` prepares delivered prompts and their
  presentation metadata for Jump and Fork. Each command selects its own public row and search helpers.
- `shell/routes/session-reference-lookup.ts` resolves titles outside the recent list and honors newer renames
  or removals. `session-transcript-model.ts` verifies the direct parent for tasks and the directory and archive
  state for references. Each viewer follows its own session while the parent composer stays mounted.
- `shell/commands/scoped-dialog.ts` closes the matching dialog when its owner retires. The shared dialog stack
  restores focus. A nested viewer or provider dialog can close without dismissing its parent.
- `home/sessions/import-session.ts` imports JSON into the directory selected when the picker opened.
  `session/commands/export-session.tsx` exports the full saved transcript for the original target across navigation.

See [Recent Sessions](../README.md#recent-sessions), [Session references](../README.md#session-references)
and [Subagent transcripts](../README.md#subagent-transcripts).

### Models, providers and settings

- [providers/catalog/providers.ts](../src/providers/catalog/providers.ts) indexes directory catalogs for the
  picker and timeline. Historical model labels remain available even when the provider is disabled.
- `providers/models/configured.ts` resolves saved, source and server defaults. `selection-machine.ts` chooses
  the model and variant together for the current scope. Visibility controls picker results and cycling.
- `providers/models/select-dialog.tsx` uses shared search and popover controls. When enabled, `manage.tsx` groups
  providers and opens `providers/connect/` for sign-in. `manage.css` owns manager styles. The picker uses
  `@opencode/ui/model-search` for matching. Provider artwork and external links use the public UI components
  `OpenCodeLogo` and `ExternalLink`. `settings/providers/` targets saved accounts by credential ID.
- `settings/timeline-detail.tsx` uses the shared timeline presets and category controls built with public UI
  components. `settings/model.tsx` keeps the optional detail configuration separate from the original Thinking
  and tool expansion preferences. The header shortcuts update the active configuration. The same model persists
  code wrapping, changed files and follow-up behavior. See
  [Model Selector Defaults](model-defaults.md) for deployment configuration and visibility rules.

### Review, context and embedding

- [review/model.ts](../src/review/model.ts) reads the latest turn, an inclusive prompt range, or a working-tree,
  branch or committed diff. `review/machine.ts` selects refreshes. For VCS comparisons, the driver combines
  file events from the same directory over 100 ms. `SessionReview` renders bounded patches with three context lines.
  `review/comment.ts` maps both sides of a patch to original lines. Comments and answer quotes become draft cards.
- `context/model.ts` calculates token usage. `context/dialog-compact.tsx` shares that result and the formatted
  session cost with the header and inspector. `context/indicator.tsx` renders the plugin ring. `context/tab.tsx`
  counts the loaded records and uses `context/format.ts` for localized dates and numbers. Raw messages use
  the shared sticky accordion header and `@opencode/session-ui/raw-message-file` for JSON, filenames and cache keys.
  Inspection and export stay scoped to the session that opened the dialog.
- `runtime/i18n/language.tsx` bridges the shared UI dictionaries and local English and Chinese translations.
  `runtime/platform/platform-bridge.ts` initializes desktop integration. `entry.tsx` mounts into the host element.
- `tailwind-sources.css` excludes app, desktop and lab sources. The shared build applies the same exclusions to
  both renderer entries. See [Direct Integration](../README.md#direct-integration-without-an-iframe).

### Meeting features

The file panel and composer each own an instance of the local workspace file-search controller. The panel requests
up to 200 files and reruns its filter on workspace changes, refresh and Retry. Composer mentions request up to
50 files and directories. The same search machine handles results, errors and superseded reads for both.
Tree drops, **Add to prompt**, and file suggestions use `composer/file-reference.ts` to build their mentions.
Workspace URI encoding, including the tree's drag payload, uses the public `@opencode/util/path` encoder.
Tree rows and grouped filter results use the main OpenCode file browser's Pierre Complete icon set and shared
selection styles. The PLM tree owns its folder guides and expansion controls.

Workspace directory listings follow the local `workspaces/files/{tree-machine,tree-store}.ts` boundary. The machine
keeps the last listing during refresh and removes descendants when a directory disappears or becomes a file. The store
shares active reads and coalesces forced refreshes. Changing workspace or pruning a directory aborts its pending reads
and settles their callers, including transports that finish late.

Read-only DOCX, PPTX, and XLSX rendering uses `@opencode/gui-plugins/microsoft-office/preview`.
PLM supplies localized labels, link handling and clipboard access. File loading, size limits and toolbar details
stay in the PLM file panel.
Vite serves Office assets without pre-bundling and removes unused emitted engines, as the main app does.

Browser storage now follows the local `runtime/persistence/storage.ts` boundary across drafts, history,
settings, language, model/session preferences, and file-tab layout. Model preference formats and recovery follow
`runtime/server/persistence.ts`; the model controller owns catalog, visibility, recency, and variant operations.
The synchronous adapter preserves existing keys, formats, source defaults, and tab-specific draft/session isolation.

| Area | Local boundaries | Responsibility |
| --- | --- | --- |
| Workspace files | `session/files/{file-tree-v2,file-tree-v2-model,file-tree,open-in-app,open-in-app-button,open-in-app-path,file-tabs,file-tab-scroll,tab,session-side-panel,virtual-scroll}.*`, `workspaces/files/{file-model,tree-machine,tree-store,path,watcher}.*`, `shell/state/{layout.tsx,session-tabs.ts}` | Main-app file boundaries and shared tree styling, with a virtualized tree and lazy folder reads rooted at the active session directory. `SHOW_FILE_TREE_PANEL` controls the left panel spanning the conversation and composer. The compact model uses `file-model.ts` without a context provider. A rounded, resizable left panel with a PLM-specific width preference. File tabs follow the main app's preview/open/close state boundary: single-click previews are replaceable, double-click or Keep open retains a file, and closing selects a neighbor or the conversation. File tabs now support horizontal drag reordering and focused Alt+Shift+Arrow keyboard moves through the local `SortableTab` and `shell/state/session-tabs.ts` boundaries. Selection, preview identity, and keyboard focus survive moves; stale drops are ignored. The strip, selection, drag orchestration, and strip styles follow the main app's `session-side-panel.tsx` boundary, using declared `@dnd-kit` dependencies. `file-tabs.tsx` owns selected-file loading and preview through `@opencode/session-ui/file`. `file-tab-scroll.ts` handles selected-tab visibility, resize, and wheel scrolling within the strip. The local `shell/state/layout.tsx` boundary persists tab order and selected file or conversation per server, workspace directory, and desktop tab's configured session storage namespace. Sessions in one workspace share tabs; switching scope or reloading restores them. Preview status stays in memory, so restored files become retained after reload as in the main app. Invalid and out-of-workspace saved paths are discarded, and storage failures leave tabs usable in memory. No router or per-session tab layout. Only the selected file is read and rendered, with workspace-filtered watcher updates through the existing event stream. Native opening is available through the desktop bridge for local servers; browser mode supports previews and copying paths. File references persist through drafts/history and are submitted with mention offsets. |
| Recorder | `session/header/recorder-control.tsx` | Controls process-wide recording and submits stopped MP3 recordings for transcription. |
| PLM projects | `my-todo/{project-selector,select-project-dialog}.tsx`, `my-todo/project-selector-compact.tsx`, `runtime/server/sync-project-compact.ts` | Selector and dialog follow the main app's boundaries and receive explicit server/project props. The compact adapter owns the active scope; project sync owns list reads, saved records, and `project.updated` events through the existing SSE stream. Reads can be retried and refresh when the stream reconnects. Sessions in one project reuse the loaded record; changing server/project disposes the old scope. Late reads and saves cannot replace a newer update or dismiss another dialog. Selection is exposed to assistive technology. No multi-server project inventory, routing, or sidebar selector. |

## Remaining compact responsibilities

The [Intentional Product Constraints](../AGENTS.md#intentional-product-constraints) define the embedding and
model controls, the **current/9** history window, Recent sessions pagination, draft and queue behavior, and
request routing. Check those requirements before adopting a main-app behavior.

### Open decisions and API limits

- Provider-specific welcome and upsell screens, MCP sign-in, docking, terminal and summary panels, an embedded
  browser, remote servers and extension hosting require product decisions. Extension hosting also needs GUI host
  contexts beyond those supplied by the compact renderer.
- The public inbox API lacks atomic reordering. The queue therefore uses admission and cancellation.
  Staged-only comparisons and arbitrary revision pairs would need both a product decision and support for
  staged changes or an explicit end revision in the public diff API.

## Validation

Run the standard checks from the PLM meeting worktree.

```sh
bun test
bun run typecheck
bun run build
```

For UI changes, run `bun run test:components` and verify the affected interaction in the existing PLM meeting tab
without restarting the app or server. For shared builds, run `bun run build:shared` with the sibling checkout
present. Check generated source maps for accidental inclusion of app or desktop sources.

For session or timeline changes, compare production entry, switching and streaming times before and after the change.

```sh
VITE_OPENCODE_7777_ACTIVATE_IN_ELECTRON_ONLY=false bun run build
BENCH_RUNS=3 bun run bench:runtime
```

The [benchmark](../scripts/runtime-benchmark.ts) accepts `BENCH_VERIFY_HISTORY`, `BENCH_VERIFY_RUNTIME`,
`BENCH_VERIFY_CONTEXT`, `BENCH_VERIFY_REVIEW` and `BENCH_VERIFY_UI`. Set the relevant flags to `true`.
Run `BENCH_VERIFY_CONTEXT` and `BENCH_VERIFY_UI` separately. The context check completes the assistant step
that the scrolling check needs to keep streaming.
Keep local evidence in ignored `node_modules/.cache/`.

For the complete earlier review and verification results, including provider dialog focus checks, run
`git show 275486f9:docs/code_parity.md` from this repository.
