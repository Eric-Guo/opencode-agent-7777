# Code Layout Parity Review

7777 is an independent Git repository: use local implementations or public shared-package exports, never
`packages/app` or `packages/desktop` source at build or runtime. Preserve existing features and deployment controls.
The [README](../README.md#code-layout-parity-review) owns detailed boundaries and contracts;
[AGENTS.md](../AGENTS.md) owns deployment rules. Earlier audits remain in Git.

## Shared and local boundaries

| Public package | Reused responsibility |
| --- | --- |
| `@opencode/client` | Data, catalogs, APIs, transport types and context-usage selection |
| `@opencode/schema/token-usage` | Latest-step and cumulative session token totals |
| `@opencode/gui-plugins` | Display-only context-usage ring |
| `@opencode/session-ui` | Timeline, attachment/comment cards, line-selection types, `DockPrompt`, `SessionReview`, context viewers |
| `@opencode/gui-plugins/microsoft-office/preview` | Office preview engines and bundled Word/PowerPoint Latin/CJK fonts |
| `@opencode/ui`, `@opencode/util` | Controls, typeahead navigation, tooltips, image previews, touch visibility, scrolling, i18n, paths and titles |

The compact stylesheet uses the public UI Tailwind theme and scans renderer and shared-component sources.
`src/tailwind-sources.css` excludes the app, desktop and lab trees. The shared build applies these exclusions to
each renderer entry while preserving its branch-local styles and utility classes.

The header uses the public `@opencode/ui/icon-button` control for Undo, Redo, Review and New session.
The local `session/header/session-header-actions.tsx` adapter owns their round sizing and tooltips.

The header uses the public `ContextUsage` indicator from `@opencode/gui-plugins/context/context-usage`.
The header tooltip and context inspector share one usage calculation and one localized USD cost through
the screen's session commands. Both use the published session and model catalog. The dialog reads raw
messages and exports from the runtime that opened it. The compact adapter owns the button and focus restoration.
The dialog follows the GUI plugin's timestamp definitions. **Session Created** uses the session's creation time,
and **Last Activity** uses the creation time of the assistant step selected for usage.

Timeline charts opt into `@opencode/session-ui/markdown-echarts` through `MarkdownCodeBlocks`.
Shared Markdown owns fence completion, source copying and block disposal. The chart adapter owns ECharts options,
controls and resizing in timeline text parts. The renderer supplies translated labels.

The same provider passes workspace image reads and the saved code-wrap preference to shared Markdown. The local
`runtime/server/image.ts` maps decoded paths to the session client's file API using public artifact MIME and
path helpers. Reads retain the active workspace as their server location. The renderer owns image retries,
cancellation, URL disposal and per-block wrap overrides. The language context has a stable module identity so
editing a preference label during development keeps mounted controls connected to their provider.

The public `createDisplayTimelineMessages` adapter supplies stable message and content objects to
`SessionTimeline`, which owns row projection. Display-only formatting of Chinese-parenthesized URLs updates
at the assistant text-part boundary. The context inspector and export retain the source text.

For user rows, `@opencode/session-ui/presentation` reads prompt metadata into the public `SessionUserPresentation`
type. The shared timeline renders quotes, plugin notes, legacy browser-element comments, and server-file
references alongside inline attachments. A reference card shows its saved path on hover without reading the
file. The compact reader preserves the order of valid entries and the existing file-comment fallbacks.
Draft restoration continues to use the presentation's display text and the original message's files and mentions.

Non-image attachment downloads use the public `SessionUserActions.openAttachment` callback. Shared cards own
pointer and keyboard activation. The compact timeline action downloads the recorded bytes, including empty
files, or reads a just-sent attachment’s local URL while it awaits admission. It shares browser download
cleanup with JSON export and base64 URL parsing with draft persistence.

The compact timeline shows **Changed files** by default through the public `SessionTimeline` and `TurnDiffSource`
APIs. A saved preference takes precedence. Shared rows own the file list, counts, patch disclosure and Retry.
Local `session/timeline/turn-diff-machine.ts` owns load, completion and retry decisions. Its `turn-diffs.ts`
driver owns the active runtime's cache while the preference is enabled. It requests a finished turn through
`session.diff` and caches it by its closing idle marker within the nine-dialog window. Steered prompts share a read.
Reads have three lines of context and a 15-second deadline. Eviction, disabling the setting and runtime retirement
cancel pending reads. The gear menu and settings persistence stay local.

`providers/catalog/providers.ts` indexes the public client’s directory-scoped provider and model lists once
per snapshot. The picker receives its own option values, including costs, capabilities and variants. Main and
read-only timelines receive a name projection through the public Session UI provider, including models from
disabled providers. Shared rows render message labels and switch notices and fall back to recorded model IDs
while an entry is unavailable. Connection eligibility continues to read current provider activation and model availability.

The Timeline menu also persists two independent expansion defaults for shell and edit tool calls. The compact
adapter passes them to the public `SessionTimeline` props `shellToolDefaultOpen` and `editToolDefaultOpen`.
Both start off. The shared timeline owns grouping, patch rendering and per-row disclosure.

Live shell rows use the public session UI provider's `shellRunning` and `shellOutput` callbacks.
The shared row follows output by cursor and reads the final page on exit. The compact runtime adapter
loads the public client’s directory inventory on the first output request and refreshes it on reconnect.
It reconciles shell lifecycle events received during a list read and cancels reads when the session or
directory changes. Completed shells with saved output render without shell API requests.

Composer conversion, edits and offsets live in `composer/{prompt,prompt-parts}.ts`. Draft restoration, DOM parsing
and history share one text/mention builder; DOM clipboard and caret behavior stay in `composer/editor/dom.ts`.
Editor DOM synchronization follows `composer/editor/{dom,machine}.ts`: matching text and mentions retain their
nodes during attachment-only updates, preserving the caret and native undo/redo. In-place store edits remain
reactive; local blank-line echoes and later explicit clears are separate transitions. Compact mention metadata
refreshes without replacing matching nodes. The rendered contract lives in `component-tests/composer.spec.ts`.
Timeline scroll decisions live in the compact `session/timeline/machine.ts`. It distinguishes a layout shift from
reader input and uses consecutive viewport measurements to preserve a pause or recognize arrival near the end.
The local interaction adapter handles DOM events and uses the same ten-pixel boundary for **Jump to latest**.
The public `createAutoScroll` hook owns the pause state and pins on content and viewport resize.
The local `session/timeline/controller-projection.ts` follows the main app's projection boundary. The timeline
and compact `runtime/server/global-sync/session-history.ts` driver use the same revert filter and nine-dialog count.
The driver reads the first page and inbox in parallel, acknowledges receipts and pages through the public client until
the visible window is full or the cursor stops advancing. The cache retains staged rows for Redo. A server revert
can schedule a refill through the runtime's refresh lifecycle. A commit invalidates any in-flight message page and
restarts the read from the latest messages.
The README documents the local runtime/cache, desktop schemas, request widgets, context details and dialog lifecycle.
`QuestionPrompt` and `PermissionPrompt` stay package-local; only their shell and styles come from `session-ui`.
Question requests follow the main app’s `session/requests/question-machine.ts` boundary locally. The pure
machine tracks option picks and custom text independently, preserves their selection order, and constructs
scalar or multiselect replies. The request-owned `question-state.ts` runs focus and reply effects, and
`question-keys.ts` maps compact keyboard shortcuts. Checked options survive edits to matching custom text.
Numbered options use the public `Keybind` control. The mounted question also handles the platform Back shortcut
from the session header and timeline. Other editors, overlays and the embedding host retain their own keyboard handling.
The local question prompt can collapse to its current question and step count while retaining in-progress answers.
The local `session/requests/question-drafts.ts` cache also restores the step, picks and custom text when a
pending question remounts after a session switch. Form settlement and successful directory reads remove stale drafts.
MCP input requests follow the local `session/requests/{elicitation-machine,elicitation-controller}.ts` boundary.
The pure module evaluates conditions against preceding visible answers and checks required fields and selection
counts. The controller retains edits by request identity. The dock uses the public `DockPrompt` shell and form
controls, including native input validation. Session and subagent requests take priority over directory-wide forms.
The compact form adapter routes answers and dismissals to their owner and reconciles pending forms on reconnect.
The production-entry fixture in `component-tests/request-routing.spec.ts` covers routing, typed replies and retry.
Web-search consent follows `session/requests/{websearch,websearch-machine}.ts`. A local state machine tracks
the choice and provider replies across HTTP, events and pending-form reads. Its pure `selectWebSearchDockView`
selector chooses the status, enabled actions and visibility of Retry and Don’t use search. The dock renders
those choices using the existing shared controls and translations. A failed lookup still lets the user decline
consent, and a missing provider requires confirmation of a replacement. The compact request model owns
child-session routing, deadlines and shared-client access. Browser coverage lives in `component-tests/websearch.spec.ts`.
Composer catalog projection stays in `composer/suggestions/catalog-compact.ts`: local/server commands share
one row builder, and context/file mentions are independent of runtime wiring. Attachment IDs reuse public
`@opencode/util/uuid`, including insecure-origin handling, instead of a duplicate compact helper.
Suggestion and recent-session popups reuse public `@opencode/ui/menu-scroll`, following the main app's
menu-scroll boundary. Local adapters retain height limits, viewport padding, keyboard reveal and search behavior.
The compact `composer/editor/suggestion-popover.tsx` renders inline suggestions, command search and the prompt-history
preview. Command, history, model and recent-session search use `shell/commands/picker-search-field.tsx` to compose
public `TextInput` with query clearing and focus return. The pickers retain their own navigation and selection handlers.
The composer editor keeps native scrolling; the timeline retains `ScrollView` for its custom thumb and keyboard navigation.
The compact composer catalog adapter reads live shared location catalogs. Owned Solid resources track each read,
replacing its status store and generation counter. Source changes and cleanup retire previous observations without
cancelling another consumer's shared request. Independent failures, retries and cache updates remain available;
render-time status reads never suspend the composer. Loading ownership remains local without a workspace provider.
Composer suggestions and the recent-session picker use shared `createTypeahead`. The composer supplies only
selectable rows and retains its compact shortcut mapping, IME handling, query resets, focus and draft effects.
Its shared list and option IDs expose the active result to the multiline editor for inline slash and @mention
suggestions, and to the search combobox for command search. Rendered accessibility, keyboard, catalog-refresh
and command-menu contracts live in `component-tests/composer.spec.ts`.

The editor runs independent file and session searches through `composer/editor/mention-search-machine.ts`
and the compact `mention-search.ts` driver. Each search waits 150 ms, cancels stale attempts and has a ten-second
deadline including decoding. Closing and reopening a query starts fresh. Local rows and completed results remain
selectable while another request is pending. A bare `@` uses the recent-session snapshot. The draft or runtime
client searches by first word or exact ID. `composer/session-match.ts` ranks consecutive title prefixes locally.
The compact catalog shows up to five other unarchived root sessions in the same directory and keeps search
results out of global state. Drafts and history preserve the selected title and ID. Requests serialize the ID
through `@opencode/util/session-mention` and adjust other mention offsets. Historical and queued prompts restore
explicit session tokens through `composer/prompt.ts`.

Composer mode and history recall follow local `composer/suggestions/machine.ts` and
`composer/editor/interaction.ts` boundaries. The persisted draft is the sole mode owner. Pure transitions own
idle/browsing recall, entry selection and restoration; one immutable signal snapshot owns the interactions.
The driver retains DOM checks, metadata, cloning and caret placement. **Add → Prompt history** and **Shift+Up**
from an empty editor open a search of accepted prompts by text and attachment filename. The picker previews rows
while leaving the current draft in place. Choosing a result loads its mentions, attachments and cards through the
same history driver as plain Up/Down recall. Session and draft-scope changes retire recall and the open picker.
Commands, history, model dismissal and attachments share one cancellable focus frame with editor/session/scope
checks. Typing and disposal retire pending callbacks.
Existing shortcuts, attachment restoration, shell gates and persisted formats are preserved.
The model picker uses public `@opencode/ui/search-list` for provider sections, combobox navigation and scrolling,
matching the main app's desktop picker. Its non-modal `@opencode/ui/popover` keeps the compact layout and focus
behavior. **Manage models** is a separate, source-controlled button below the results. Arrow keys select only model
rows. The picker reads the integration catalog only when open with an OpenAI model selected. A Solid resource
tracks refreshes and discards superseded results. Local `session/composer/timeline-actions.ts` supplies the
shared budget notices with the mounted picker's open action when a root session can choose a model.
The model manager uses `@opencode/ui/collapsible` for direct providers, the Console workspace and its nested
providers. The shared control links each trigger to its expanded content. The compact catalog keeps expansion
per group, opens matching groups during search and applies provider visibility changes to every model in the group.
The picker, manager and connection dialog use the local `providers/provider-icon.tsx` adapter with the public
`@opencode/ui/provider-icon` lookup and renderer. The compact OpenCode mark and fallback asset remain local.
Provider sign-in and MCP elicitation use `runtime/server/form-conditions.ts` to evaluate wire conditions.
The two forms supply their preceding answers and keep their own defaults and validation.
The language adapter reuses the public UI template formatter and parameter type for ordinary, plural and synchronous
translations. `runtime/i18n/language.tsx` also owns `UiI18nBridge`, following the main app's language boundary;
`app.tsx` only composes providers. Compact locale detection, storage and eager English/Chinese dictionaries stay local.
Shared controls read close, clear, send, stop, attachment and question labels from the public UI dictionary.
Queue controls reuse the same delivery labels as follow-up settings. The compact Chinese steer tooltip stays local.
The compact translator checks keys at compile time and looks up server-provided permission names at runtime.
File-mention search follows the main app's separate file-lifecycle machine pattern with local
`workspaces/files/search-machine.ts`. It owns request attempts and status transitions; `model.tsx` drives HTTP reads
and cancellation through public `@opencode/util/abort`. Replaced or cleared requests cannot publish paths or change
the current status. Query limits, deduplication, error recovery and the existing reactive status API are preserved.
Recent-session search follows the main app's `home/sessions/search-machine.ts` boundary locally. It decides when
to look up an exact ID, merges directory-scoped results and requests enough rows to fill the page. The page loader
runs the title query, exact lookup and cursor backfill under one 30-second deadline. Cancelling a search settles
the caller even if a read ignores abort. The query driver owns debounce and cancellation, and the load machine
retains rows, query and cursor for Retry. The background directory snapshot uses the same loader and the active
runtime or draft's client. Only the latest refresh can publish results or offer a banner retry.
Recent-session rows, exact-ID lookup, session actions and post-delete navigation use `sameDirectory` from
`@opencode/util/path`. The open picker, VCS review and integration catalog use it for directory-scoped events.
Matching handles trailing slashes and Windows drive or UNC spelling while keeping POSIX paths case-sensitive.
Review follows the plugin's `review/{machine,model}.ts` boundary locally. The machine routes reconnects and the
captured session's execution outcomes and reverts to an immediate refresh. File events schedule a refresh only
for a VCS comparison in the same directory. The review driver owns the 100 ms trailing timer and selects the
active request. The dialog and inline turn diffs use `runtime/server/operation.ts` to bound fetching and decoding
at 30 and 15 seconds respectively. Switching sources or closing the dialog settles the old caller even if the
transport ignores cancellation. The review machine discards late results and keeps Retry on the selected comparison.
The dialog subscribes to the existing event stream for its activation.
Queue actions and history undo/redo now follow local `session/composer/queue-machine.ts` and
`session/revert-machine.ts` boundaries. Their drivers own requests and subscriptions; one immutable signal snapshot
owns each lifecycle and attempt. Switching or reactivating a session settles the old caller and releases its UI
ownership. Queue Undo requires HTTP success or an explicit cancellation event before merging the latest draft;
delivery and missing rows cannot restore it. Queue writes keep the existing transport deadline. History actions have
a 30-second bound; confirmed boundaries and restored drafts survive stalled or failed history refreshes, whose
shared loading state remains independently owned. Uncertain outcomes trigger existing reads, without write retries.
The local queue machine also owns the row projection. It reads saved references, quotes and notes through the
composer's presentation reader. The controller reconciles the projected rows so a refresh can update
their text and counts while the reader keeps keyboard focus on the same action.
Queued-prompt editing uses the local composer and stashes the complete prior draft for the current activation.
The edit rebuilds mention ranges and compact cards while retaining stored files and opaque model-visible context.
Enter replaces the queued suffix in order through public prompt admission and inbox cancellation. Mod+Enter
steers the edited prompt after confirming the original is still queued. The driver rolls back failed admissions
and checks delivery before restoring an edit for retry. Escape restores the prior draft.
Queue editing and Undo use the same check for whether stored cards reproduce the full model-visible text.

The compact queue panel supports pointer and keyboard reordering. The controller captures the session activation
and row order at pickup. The local `session/composer/queue-panel-machine.ts` selects keyboard destinations and
maps drop positions to that captured order. The panel commits a keyboard move once its target is mounted.
The local `session/composer/queue-edit.ts` driver uses public prompt and inbox APIs to
replace the changed suffix. It checks the admitted payloads before withdrawing originals and reconciles
partial failures against inbox and delivery evidence. The machine keeps the requested order visible while the
rewrite runs. Row actions target the surviving inbox IDs after settlement.

The compact Recent sessions picker owns JSON import in `home/sessions/import-session.ts`. It captures the active
directory when the file picker opens and sends the transcript to the public client's `experimental.session.import`.
The server validates and upgrades the messages. Importing refreshes an open session search and leaves the
current conversation and its draft in place.
JSON export follows local `session/commands/{export-machine,export-session}` boundaries. The exporter keeps
its original target across navigation and serializes requests. A 60-second deadline covers fetch and decoding;
timeout or disposal dismisses loading, aborts the read and rejects late downloads. Notifications follow the active
language provider. Synchronous disposal prevents unsent requests and suppresses remaining completion effects.
No shared exports or app-source dependencies are added. Machine tests and the existing queue/revert/transfer suites
cover these contracts alongside the local export-driver suite.

The current root session and recent-session rows share the compact `session/header/session-options.tsx` menu.
The local `session/session-copy-menu.tsx` follows the main app's Copy submenu boundary. It uses the public
`@opencode/session-ui/copy` helper to copy the selected session ID, title or project ID. The public fallback-title
predicate and a blank-title check determine when Title appears. The local `session/commands/rename-session.ts` owns
the manual title write and recent-list refresh. It preserves a newer title if another rename lands during the request.
**Regenerate title** in both menus uses the public client's `session.update` with an empty title. The local
`session/commands/regenerate-title-machine.ts` owns admission, rename revisions and retirement by attempt.
The `regenerate-title.ts` driver confirms the saved title after HTTP success, a write timeout or a transport error.
It can refresh recent sessions after navigation within the same server and directory. A matching rename during the
confirmation read suppresses the stale result and refreshes the lists. Local title writes serialize while generation
is pending, and deletion retires the attempt.
The local `session/delete-machine.ts` owns delete confirmation and retry. A missing-session response counts as
success only for the selected session and pending attempt. The compact `session/commands/session-actions.tsx`
drives both dialogs through public UI controls. Its shared write helper captures the target and accepts a matching
server event or HTTP success within 15 seconds. Active-session deletion uses the existing navigation and draft
activation paths. The context inspector, session menus and `/export` share a screen-owned exporter. A recent-row
action uses the selected row's session ID.

`shell/commands/scoped-dialog.ts` assigns a fresh ID to each Rename, Delete, message picker, fork confirmation,
transcript, Context, Review, Manage models and Connect provider opening. The public `@opencode/ui/context/dialog`
stack guards deferred opens and restores focus. The compact adapter closes the matching layer on abort and
releases its listener on close. The abort callback settles fork confirmation even if its layer was still waiting
to open. Context and Review capture the runtime and focus destination for each opening.

The source-gated model manager ignores a pending import's result if its composer owner changes or another dialog opens.
The manager pushes Connect provider as a child. Done dismisses just the active child, so the manager retains its
search and the Connect provider button regains focus. Selecting a connected model closes the child and its
own manager before returning focus to the composer.

The public timeline’s `onNavigateToSession` callback opens a subagent task or completion notice in
`shell/routes/session-transcript.tsx`. The viewer verifies the immediate parent. The shared Markdown provider's
`sessionTitle` and `openSession` callbacks use the same viewer for references in prompts and answers.
`shell/routes/session-reference-lookup.ts` resolves unknown titles on first mention. Its local
`session-reference-lookup-machine.ts` follows the main app's title lookup boundary and retains rename and removal
events that overtake a metadata read. Opening a reference rechecks its ID, archive state and directory before
reading messages. Copy and follow-up quotes keep the source token.
The Markdown `sessionMenu` callback connects drafts, messages and nested viewers to the compact
`session/session-reference-menu.tsx`. The menu uses the same lookup as the links in its view. It opens a
read-only transcript or copies the ID or title through the same helper as the session copy menu.
The recent-session picker accepts raw IDs and prefixed references through `@opencode/util/session-mention`.

Each open transcript uses the compact runtime’s latest nine dialogs and receives events from the existing stream.
The compact `shell/routes/session-transcript-model.ts` owns metadata validation, reads, reconnect and disposal.
The dialog presents read failures and deletion and returns focus to the opener on close.
`shell/routes/session-ui-provider.tsx` now wires the main timeline and read-only transcripts through the same
public data and Markdown providers. Each view supplies its own session document and navigation callbacks.
The shared compact wiring applies reasoning and tool expansion preferences and binds shell reads to the displayed runtime.

The public timeline’s **Fork from here** action and `/fork` share `session/{fork-machine,fork}.ts`.
The active directory’s command catalog determines whether `/fork` opens the local picker or runs a
deployment-defined command. Both fork entry points use the public session client, share prompt reconstruction
with Undo, and protect edits made before or during creation.

The header's **current/9** counter opens **Jump to message** through `session/commands/dialog-jump-to-message.tsx`.
`session/commands/fork-dialog.tsx` opens the fork picker and confirms draft replacement. Both adapters use the
local `message-picker.tsx` with the public `SearchList` and `Dialog` controls, scoped to the session activation.
Both pickers and the review range use the delivered-prompt filter in `session/session-domain.ts` over the nine
visible dialogs. `@opencode/session-ui/message-picker` supplies their label fallback and row search. Fork
matches literal internal whitespace. Jump normalizes whitespace and returns the first matching excerpt
from display text, inline and server-reference filenames, quotes, file comments and note labels. Selecting a
Jump result focuses and scrolls the embedded transcript through `session/timeline/interaction.ts`.

Transport scheduling follows local `runtime/server/{request-queue-machine,request-queue}.ts` boundaries.
The pure machine owns slots, FIFO eligibility, request IDs and stall warnings; the driver retains fetch, abort signals,
promise callbacks and timers. The shared fetch/origin budget, synchronous free-slot dispatch, slow-request limits,
event-stream bypass, header deadlines and response-body cancellation remain unchanged. Compact FIFO scheduling and
transport lifetime stay local; the main app's priorities and disposal API are not adopted. Machine and transport tests
cover stale completions, watcher cleanup, cancellation between grant and dispatch, and synchronous fetch failures.

Startup, runtime attachment, activation reads, session switching and New session admission now use the local
`runtime/server/load-machine.ts` finite-read boundary. It replaces independent generation counters and busy
flags while leaving the main app's multi-server registry and workspace providers outside the compact runtime.
The saved-session lookup in `global-sync/session-load-current.ts` uses the same ID-specific not-found
predicate as session actions. A temporary or mismatched response goes to startup Retry with the tab record
and draft intact. A confirmed deletion opens the saved draft in its directory.
The local `runtime/server/errors.ts` uses the public client's tagged error guard and also recognizes the
legacy missing-session message. It uses Effect schemas to decode config and model details for display.
Stream activity, handshake and retry backoff follow the local `server-sync/{connection,machine}.ts` boundary.
The first greeting reconciles both pending request lists with the active directory. Heartbeats renew stream readiness
and the idle deadline. Hydration scheduling, loading and coalescing follow `refresh-machine.ts`. Drivers own
controllers, timers and caller settlement. Machine snapshots live outside mutable Solid stores.

Session activation and transcript refresh share `SessionRuntime.refreshStatus`. The runtime owns the bounded
`session.active()` read and its status revision check. On failure, activation falls back to idle and a read-only
transcript retains its last status.

The compact runtime keeps HTTP queue receipts in `runtime/server/global-sync/session-cache-pending.ts`.
It reconciles them with the public client's inbox by ID and by the revision at which a snapshot started.
The message cache uses the same queue edit to hide removed prompts and show readmitted ones. The data adapter
publishes the queue and transcript together, including when an event delivers an HTTP-only prompt.

Root-session transcripts use the public `SessionUserActions.pending` interface for waiting labels and the
**Move to queue** and **Delete** menu items. The compact runtime distinguishes a local sending echo from an
admitted steer. It reads the shared client's pending status once delivery modes agree and accounts for earlier
HTTP receipts against the current execution boundary. The queue panel and transcript share the compact queue
machine. A matching delivery change or cancellation can settle the write before HTTP. A delayed admission
echo preserves a confirmed move or withdrawal. After an idempotent Delete response, a delivery event or a
fresh history read can still confirm that the message was delivered. Only queue Undo restores the draft.

Draft and active-session reads share `read-client.ts` beneath public `createData`. It combines the data owner
and caller signals, bounds decoding through `operation.ts` and checks cancellation before returning results.
The active session adds revision and message-page guards plus shell inventory routing. Startup, activation, catalogs
and hydration passes have 60-second deadlines. The error banner offers localized Retry without restoring over
an edited draft. Non-AI session loading uses the public `Loader`.

Submission follows local `composer/{machine,submit}.ts`: synchronous admission and captured targets, with separate
60-second creation/configuration/admission bounds. Matching SSE admission can confirm success before HTTP;
history records once and retired responses cannot overwrite newer drafts. Existing-session sends retain their
original target after navigation, while departed drafts reject promotion. Interrupt retains `resume: true` and a
60-second deadline. Uncertain outcomes reconcile through reads without automatic write retries.
Local `composer/retry.ts` reuses the admission ID on an explicit resend of the same restored prompt, including
after reload. The compact fingerprint covers the outgoing request and backend. Timeline and inbox evidence
can settle a retry locally, and replayed HTTP receipts leave queue membership to the existing inbox refresh.
The optional draft record can reconstruct the original model while the catalog loads.
Model selection follows the local `providers/models/{configured,selection-machine}.ts` boundaries. The catalog
resolver applies saved, source and server defaults in order. The selection machine picks an available model and
its variant together from the scoped draft, durable session or global fallback. The composer applies per-model
preferences and agent defaults when the winning choice inherits a variant. A ten-second acknowledgement
deadline retains local preferences, and older cancellation or acknowledgement cannot retire a newer choice.
Optional agent-catalog stalls do not disable successfully loaded models.

Permission/question replies and directory lists use compact-local `session/requests/{reply-machine,list-machine}.ts`.
The directory request reader in `sync-compact.ts` merges events by session and request ID and checks the
active runtime, directory and read attempt before publication. Each adapter uses its public client payload
type throughout the read. The prompt widgets use the client's `PermissionReply` and `FormOption` types.
Replies have 15/30-second deadlines respectively. List reads cannot release active replies; SSE-created requests
survive older snapshots, and settled IDs cannot be resurrected. Attempt IDs reject older HTTP completion after an
SSE acknowledgement and a subsequent reply. Child routing, notification delivery, answer state and web-search
behavior retain their existing owners. No app-source imports, parent edits or shared-package exports are added.

Permission notification delivery follows the main app's separate notification machine and driver boundaries.
The local `shell/notifications/machine.ts` owns deduplication, attempt IDs and retirement. The driver retains
translated copy, desktop-first delivery and the browser fallback. The permission adapter scopes the controller
to a runtime activation and verifies that the request still belongs to its active tree. Refresh can notify again
for the first pending request, while older permission grants cannot deliver after a refresh, reply or navigation.

The request dock shares one session-tree projection across permission selection, form selection and notification
when a pending owner joins the tree. `session/requests/session-request-tree.ts` walks descendants breadth first
and also supplies branch membership for recent-session deletion. Permission delivery rechecks current membership.
The compact `session/requests/request-ancestry.ts` driver follows missing parent IDs
through public `session.get` reads for pending permissions, questions and web-search forms. Walks share reads,
release them on settlement or navigation, and offer Retry on a failed read or a 30-second chain deadline.
The recent-session picker retains its 12-row pages.

Attachment preparation follows local `composer/attachments/{preparation-machine,preparation}.ts`, using the main
app's upload machine/driver separation without a global upload service. The PLM audio destination passes the original
`File` to the public client's binary write. The server-info lookup and write share the preparation signal. A cancelled
lookup cannot start a write, and a late write cannot insert a path into a replacement draft. Image, PDF and text files
remain inline. Paste and drop gestures capture draft ownership before work begins.
Reset/restoration, navigation and disposal retire pending reads; completed files and ordinary edits retain the
existing compact draft rules. A 60-second inactivity deadline
begins after selection and renews after each processed file. Send and alternate delivery wait for all preparation,
with a public `Loader` and cancellation control; typing and Stop remain available. Attachment format detection and
picker filters share `runtime/platform/file-picker.ts`; notification delivery uses the shell boundary. Attachment
operations share error handling in `composer/attachments/attachments.ts`; the PLM composer retains paste and drop
without a direct picker or its focus-completion lifecycle. Tests cover stale results, partial failures,
cancellation, timeout/retry, send admission, caret preservation and native undo/redo.

Inline attachment persistence follows the main app's `runtime/persistence/drafts.ts` boundary. The compact
adapter reads the source once to produce the stored data URL. It derives the SHA-256 ID from those same bytes
through the public `@opencode/util/base64` decoder. Browsers without SubtleCrypto keep the random-ID fallback.
Legacy URL-only drafts and the existing filename, MIME and content-ID fields remain readable.
The compact picker uses public `@opencode/session-ui/pierre/media` helpers to normalize declared MIME and
filename extensions. Its own attachment policy supplies format fallbacks and bounds content inspection.
`runtime/persistence/base64.ts` reconstructs data URLs for draft restoration and queued-prompt requests.

The compact composer uses `@opencode/ui/motion/presence` for drag-and-drop feedback and alternate delivery controls.
The shared lifecycle retains outgoing values and observes reduced motion. The CSS exit falls back to its computed
duration plus 50 ms of grace, using a 250 ms base for animations with no duration. Reappearance, identity or
element changes, and disposal retire the previous exit.

The compact-only `shell/commands/menu-dismiss{,-machine}.ts` owns model-picker close work: detach, retain the
existing two-frame focus delay, then act once, with a 600 ms deadline. Reopening, draft/session replacement and
disposal cancel stale callbacks; lazy model-manager completion checks the same ownership. The PLM Add menu uses
the adapter to preserve search focus when opening prompt history. These implementations use existing public UI
motion and control APIs, with no parent-package edits, app-source imports or new shared exports.

Answer quoting follows local `session/timeline/{quote-text,quote-machine,quote}` and `composer/quote-position.ts`
boundaries. The reader uses the public timeline projection to recognize text parts belonging to one answer.
The machine retains the selected excerpt while it is offscreen and remembers Escape for that range. The timeline
component measures placement, handles keyboard focus and adds the quote through the active composer.
Session history review uses public `session.diff` with inclusive `from` and `to` prompt IDs from the existing
nine-dialog window. It shares the timeline's revert filter and the message picker's display labels.
Latest-turn, session-history, working-tree, branch and committed reviews use the public `SessionReview.onLineComment` callback
and `session-diff` parser. The compact `review/comment.ts` adapter maps both sides of partial patches to their
original line numbers using the diff already on screen. The review panel accepts a comment only while that
comparison is current and the same composer owns the draft.

Both actions append removable cards through the active composer. Optional card lists in tab drafts and history
carry quotes and file comments through reload, Undo, fork and explicit retry. The message request sends readable
text and presentation metadata, keeping mention offsets relative to the user's text. Queue Undo restores cards
after cancellation and preserves hidden text from other clients. Server slash commands leave cards in the draft.

## Remaining compact responsibilities

- Embedding controls, `current/9`, tab keys, welcome, local assets and the recent-session picker's 12-row page size.
- Deployment-owned model defaults, provider and model visibility, and the persisted server/directory/session/agent scope.
- Nine-dialog hydration and snapshot retention stay local to the runtime. The receipt cache preserves compact queue ordering and acknowledgement timing.
- Compact draft formats (including inline URLs), comments, undo/redo, request routing and suggestion filtering, keys and sizing.
  Queue undo preserves unrepresentable context and merges the latest draft only after cancellation.
  Answer selection, custom editing, focus and collapse state stay scoped to the mounted question.
- Review requests retain three context lines, bounded patches and 100 ms file-event coalescing.

## Meeting features

The file panel and composer each own an instance of the local workspace file-search controller. The panel requests
up to 200 files and reruns its filter on workspace changes, refresh and Retry. Composer mentions request up to
50 files and directories. The same search machine handles results, errors and superseded reads for both.
Tree drops, **Add to prompt**, and file suggestions use `composer/file-reference.ts` to build their mentions.
Workspace URI encoding, including the tree's drag payload, uses the public `@opencode/util/path` encoder.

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

## Requires a product decision

The opt-in model manager supports generic provider sign-in and saved credential management for advertised
methods. Provider-specific welcome and upsell screens and MCP sign-in remain separate product decisions.
Staged and arbitrary Git revision comparisons, docking, terminal, summary panels, browser, remote servers
and extension hosting require a product decision. Public APIs also lack atomic queue
reordering, staged-only/end-revision diffs and GUI host contexts.

## Validation

Run `bun test`, `bun run typecheck`, `bun run build`, and browser interactions without restarting app/server.
Request widgets, pickers and the composer also use `bun run test:components`. Keep evidence in ignored `node_modules/.cache/`.

Session mentions and reference menus (2026-12-12). All 800 Bun tests, 172 component tests and 12 focused
production browser tests passed. Typecheck and both builds passed. The 2,008 standalone and 2,035 shared maps
contained no app or desktop sources. The production fixture verified draft reload, ID submission, prompt recall,
independent file results and focus restoration in nested transcripts. A queue regression test reproduced a
spurious readiness warning during cleanup after client detachment and verified that cleanup preserves prior errors.
On port 4777, title search returned two same-named sessions. Tab inserted a reference and Escape dismissed its
menu. The chart and `1/9` counter remained visible with an empty composer. The three-run production benchmarks
each made 138 requests across 22 endpoints. Median entry, switching and streaming times went from 153.3, 82.9
and 86.9 ms to 152.7, 70.8 and 87.4 ms. Evidence is in `node_modules/.cache/session-mentions-parity/`.

Model catalog projections (2026-12-11). All 791 Bun tests and 168 browser tests passed, along with typecheck
and the standalone and shared builds. The catalog fixture verified the picker’s Latest badge, the transcript’s
original model label, and a disabled provider’s historical label. The fixture waits for Escape to return focus
before opening Recent sessions. Both builds had zero app or desktop source paths in their maps. The three-run
production benchmarks each made 108 requests across the same 20 endpoints, including seven reads each for
providers, models and the server default. Median entry, switching and streaming times were 168.4, 82.2 and
90.9 ms before the refactor and 165.0, 80.6 and 90.3 ms after it. On port 4777, model search and Escape worked
with the original empty draft, transcript labels and Ready at `1/9`. Evidence is in
`node_modules/.cache/model-catalog-parity/`.

Composer and picker search fields (2026-12-11). All 791 Bun tests and 168 browser tests passed, along with
typecheck and the standalone and shared builds. The composer fixtures exercised pointer Clear in command search
and keyboard Clear in prompt history, including focus and highlight restoration. Both source-map sets contained
zero app or desktop paths. On port 4777, Clear returned focus to model, recent-session and history search.
Escape returned focus to the composer or the Recent sessions trigger. Inline command navigation worked and the
tab returned to the original empty draft with the session Ready at `1/9`. Evidence is in
`node_modules/.cache/composer-picker-parity/`.

Session-read boundaries (2026-12-11). All 791 Bun tests and 168 browser tests passed, along with typecheck and
the standalone and shared builds. Focused tests covered a rename during title lookup and cancellation when
Changed files was disabled. The production fixture verified nine-dialog hydration, Undo and Redo, and Retry
after stalled history and review reads. Both versions made 139 requests with matching counts across 22 endpoints.
Three-run medians for entry, switching and streaming went from 150.6, 72.6 and 85.1 ms to 162.7, 77.9 and 86.6 ms
in the follow-up run after the component suite. Source maps contained zero app or desktop paths. On port 4777,
Escape from Jump to message and Review returned focus to their openers with the same session and draft at `1/9`.
Logs and benchmark results are in `node_modules/.cache/session-read-parity/`.

Jump and Fork dialog boundaries (2026-12-11). All 789 Bun tests, 168 browser tests, typecheck and both builds
passed. The browser fixture checked fork creation from an attachment-only prompt and closure when the active
session retired. The 2,008 standalone and 2,036 shared source maps contained zero app or desktop sources.
In a fresh in-app tab on port 4777, both pickers found the active prompt. Escape returned focus to the header
counter from Jump and the composer from Fork, with the same draft and session Ready at `1/9`.
Logs and the source map audit are in `node_modules/.cache/message-picker-parity/`.

Queued-prompt panel extraction (2026-12-11). All 789 Bun tests, 167 browser tests, typecheck and both builds passed.
The baseline queue fixture timed out once waiting for the second keyboard announcement after a failed reorder.
The focused and full browser runs passed that case after extraction. All 2,008 standalone and 2,035 shared source
maps were checked for app and desktop modules, with zero matches. A read-only smoke check in a fresh in-app
browser tab on port 4777 showed Ready at `1/9`. Evidence is in `node_modules/.cache/queue-panel-parity/`.

Title regeneration (2026-12-11). All 786 Bun tests and 31 session-options browser tests passed, including lost
write responses, late responses after retirement, and a shared loading toast for concurrent sessions. Typecheck
and both builds passed. The 2,008 standalone and 2,035 shared source maps included the local machine and contained
zero app or desktop source modules. On port 4777, both menus exposed Regenerate title and Escape restored focus
to each opener. The session stayed Ready at `1/9`.

Session status reads (2026-12-10). All 782 Bun tests, the eight transcript and session-reference browser tests,
typecheck and both builds passed. The standalone and shared source maps contained zero app or desktop source modules.
The three-run benchmark recorded 87 requests across the same 17 endpoints before and after, including six status reads.
Median entry, switch and streaming times went from 165.5, 81.6 and 88.3 ms to 167.5, 79.1 and 90.9 ms.
On port 4777, dismissing Jump to message returned focus to the counter with the session Ready at `1/9`.

Committed-revert history (2026-12-10). When a commit interrupted pagination, the runtime cancelled the
older page load and filled the visible window with a single post-commit first-page read plus any required cursor pages.
All 782 Bun tests, typecheck and the standalone build passed. The production history fixture showed the
expected nine turns and a `9/9` counter on reopening, Undo and Redo.

Dialog ownership and web-search consent (2026-12-10). The source reference was OpenCode `th2.4.5`.
All 46 web-search unit tests passed. The full Bun suite reported 781 passes and one failure. The committed-revert
history test made an extra request for the first page, also reproduced on an untouched copy of 7777 at `4e0d4e28`.
Typecheck and both builds passed. All 2,008 standalone and 2,035 shared source maps had zero
`packages/app` or `packages/desktop` source modules.

All 164 browser tests passed. The fixtures exercised provider and consent writes, including retries and
confirming a replacement provider in a child session. A delayed manager import preserved the draft and focus
when Rename opened in the same session or a new session, and when Rename closed before the import finished.
The production Context and Review fixture passed, including restoring the composer caret after `/context`.
In the running app on port 4777, Escape returned focus to each header trigger with the counter at `1/9`.

Session dialog retirement (2026-12-08). All 806 Bun tests and 161 browser tests passed, along with typecheck
and the standalone, shared and browser-enabled builds. All three output sets had zero app or desktop sources
in their maps. Browser fixtures covered cancellation during navigation, fork confirmation and reopening a loading
transcript. The live app returned focus after cancelling Rename and Delete and dismissing Jump to message at
`1/9`. The three-run production check passed nine-dialog history and scrolling with the same 138 requests
across 22 endpoints as the previous build. Logs are in `node_modules/.cache/scoped-dialog-parity/`.

Shared transcript wiring (2026-12-08). All 806 Bun tests and 161 browser tests passed, along with typecheck,
the standalone and shared builds, and a browser-enabled production build. All three output sets had zero app
or desktop sources in their maps. The production history and scrolling checks passed before and after the
refactor. Both three-run benchmarks made 138 requests across the same 22 endpoints with matching counts.
Median entry, switching and streaming times changed from 143, 80 and 87 ms to 148, 79 and 86 ms. The live
timeline showed its chart and returned focus to Jump to message at `1/9` after a page reload.
Evidence is in `node_modules/.cache/transcript-parity/`.

Attachment normalization (2026-12-08). All 806 Bun tests and 161 browser tests passed, along with typecheck
and the standalone and shared builds. The shared media helpers matched the previous attachment MIME results
across 2,880 cases, and both picker filter lists matched. Build source maps contained zero app or desktop modules.
The live Add menu restored focus to its trigger on Escape at `1/9`. Logs are in `node_modules/.cache/attachment-parity/`.

Provider icons, form conditions and prompt selection (2026-12-08). All 803 Bun tests and 161 browser tests
passed, along with typecheck and the standalone and shared builds. All 11 provider cases also passed against
an opt-in production build. The three builds contained zero app or desktop sources in their source maps.
The default standalone build included provider icons and omitted model management and connection modules.
The live agent on backend `0.0.0-dev-202612081225` kept its `1/9` counter and restored focus after dismissing
the model picker, Jump to message and the session-history review. The page was refreshed during verification.

Provider connections (2026-12-07). All 803 Bun tests and 161 browser tests passed. With Solid's browser
condition, 69 provider, connection and model tests passed. Typecheck passed. The opt-in production build
passed all 11 provider browser cases against a fixture API, including connecting from an empty catalog,
waiting for a newly published model, and selecting it while preserving the draft and restoring editor focus.
The live default deployment on backend `0.0.0-dev-202612071150` kept Manage models hidden and restored
composer focus after picker dismissal at `1/9`. Credential writes used the fixture API.

Standalone and shared builds passed with both values of `manageModels`. The 7777 entry reached the
connection dialog only in the enabled builds. The default outputs contained 2,008 and 2,035 source maps,
and the enabled outputs contained 2,015 and 2,046. All four map sets had zero app or desktop sources.
Both shared builds retained the sibling renderer entry.

Queued-prompt reordering (2026-12-06). The production queue fixture exercised pointer and keyboard drops,
cancelled and stale gestures, rejection, and focus retention. It checked the order returned by the next inbox
read and used a replacement ID for a subsequent removal. The live 7777 session had no queued rows.
All 787 package tests passed. Running the focused queue and request suites with Solid's browser condition
reported 99 passing cases. Typecheck, 13 queue and language browser cases on Vite dev, and all 11 queue
cases on the production preview passed. The standalone and shared builds included the local queue panel,
with zero app or desktop sources across their 2,008 and 2,035 source maps respectively.
Evidence is in `node_modules/.cache/queue-reorder/`.

Composer suggestions, prompt history and title regeneration (2026-12-04). The browser fixtures checked active-option
IDs through keyboard and catalog updates, preview and restoration of history entries, and draft preservation on
dismissal. Title fixtures covered both menus, a 204 without a rename event, navigation, a competing rename,
deletion and timeout. The live agent exposed the slash list, opened history from Add and Shift+Up, and returned to
an empty composer at `1/9`. The live menu exposed **Regenerate title**. Title writes ran in fixtures.
All 758 Bun tests and 142 browser tests passed, along with typecheck and the standalone and shared builds.
Build source maps contained zero app or desktop modules. Logs are in `node_modules/.cache/three-parity-gaps/`.

PLM workspace files (2026-12-03). Browser tests exercised all three file-reference entry points through reload
and submission, including the submitted URI and mention offsets. The panel fixture covered Retry, refresh and Escape.
The live meeting tab restored its file tree after filtering and retained its empty draft, idle recorder and `3/9` count.
All 884 Bun tests and 140 browser tests passed, along with typecheck and both builds. The standalone and shared
source maps contained zero `packages/app` modules.

Question keyboard navigation (2026-12-03). The browser fixture reproduced a number key leaving the requested
option unchecked. The updated widget selected and toggled numbered answers, kept digits typed into custom text,
and restored the selected answer on Back. Production-entry tests exercised the Mac and Windows bindings from the
session header, including collapsed prompts, an open picker and a reply in flight. The in-app browser also
verified selection and Back in the local question fixture.
All 756 Bun tests and 133 browser tests passed, along with typecheck and the standalone and shared builds.
Both builds' source maps contained zero app or desktop modules. Logs are in `node_modules/.cache/question-shortcuts/`.

Session history review (2026-12-03). A narrow-screen browser fixture selected from nine visible prompts, checked
the inclusive range sent to the server, and added a historical line comment to the existing draft. A separate
fixture reverted a selected prompt and verified the dialog returned to the latest turn. The live agent displayed its
one-prompt range and returned to the conversation at `1/9`.
All 754 Bun tests and 130 browser tests passed, along with typecheck and the standalone and shared builds. Both
builds' source maps contained zero app or desktop modules. The production review benchmark also passed its VCS
comparison and timeout/retry checks. Logs are in `node_modules/.cache/history-review/`.

Question draft recovery (2026-12-03). The production browser fixture reproduced a reset to step one after
switching sessions. It now restores separate drafts for two sessions with the same form ID, retains unfinished
custom text and selection order after a failed reply, and starts fresh after a successful reply.
All 752 Bun tests and 128 browser tests passed, along with typecheck and the standalone and shared builds.
Both builds' source maps include the local draft cache and zero app or desktop modules. Logs are in
`node_modules/.cache/question-drafts/`.

Question prompt collapse (2026-12-03). The browser fixture retained a checked option and multiline custom answer
across keyboard collapse and expansion, submitted the expected reply, and opened the next request expanded.
The production language fixture switched from English to Chinese with the question collapsed and restored its draft.
All 750 Bun tests and 127 browser tests passed, along with typecheck and the standalone and shared builds.
Both builds' source maps contained zero app or desktop modules. Logs are in `node_modules/.cache/question-collapse/`.

VCS review comments (2026-12-03). The working-tree fixture reproduced a line click that opened no comment editor.
The updated production fixture added three comments on the same path from different comparisons, including a deleted
branch line and a committed addition against a named base. All three cards retained their respective previews after
reload. The live agent had empty comparisons and returned to its conversation at `1/9`.

All 750 Bun tests and 126 browser tests passed, along with typecheck and both production builds. Their source maps
contained zero main-app or desktop modules. The production review benchmark exercised the existing refresh, Retry,
and base-selection behavior. Both runs made 103 requests across 19 endpoints with the same 12 VCS comparisons.
Evidence is in `node_modules/.cache/vcs-review-comments/`.

Session references (2026-12-03). The production fixture opened an older session from both a prompt and an answer,
navigated a nested reference, and returned to the original draft and opener. It also checked that copying and
quoting a partial title kept the original token, and that a late lookup could not restore a deleted link.
On the running agent, a prefixed ID found the expected Recent sessions row. Escape returned focus to the picker at `1/9`.

All 750 Bun tests and 125 browser tests passed. The four reference tests also passed against the browser-enabled
production build. Typecheck and both standalone builds passed. Their source maps contained zero app or desktop
source modules. Each three-run benchmark made 87 requests across the same 17 endpoints. Across two comparisons
in opposite order, the six-run median changed from 143 to 146 ms for entry, 71 to 79 ms for switching, and stayed
at 88 ms for streaming. Evidence is in `node_modules/.cache/session-references/`.

Quote selection (2026-12-03). The browser regression reproduced a highlighted excerpt losing its action after
scrolling away and back. The updated fixture recovered the action, kept Escape dismissal across scrolling,
and reselected the same text to add exactly one card beside an existing draft. The live agent passed the scroll
and keyboard checks and returned to its empty draft at `1/9` after the temporary card was removed.

All 750 Bun tests and 121 browser tests passed, along with typecheck and the standalone and browser-enabled
production builds. Both sets of source maps contained zero app or desktop source modules. Three-run median
entry, switch and streaming times went from 149, 82 and 91 ms to 149, 83 and 92 ms. Both runs made 87 requests
across the same 17 endpoints. Evidence is in `node_modules/.cache/quote-selection/`.

Follow-up cards (2026-12-03). The production fixture selected a multiline answer excerpt and added a comment
on deleted line 42 of a partial patch. Both cards survived reload, appeared in the optimistic and delivered
transcript, and returned through history recall. Separate fixtures exercised slash-command success and failure,
retired selections, Undo and fork. The live tab added and removed a quote, returned focus to the composer, and
showed Ready at `1/9`. Its latest turn had no file changes.

All 750 Bun tests and 120 browser tests passed. The four follow-up browser tests also passed against the
production bundle. Typecheck and the standalone, browser-enabled and shared builds passed. Their source maps
contained zero app or desktop source modules. Before/after three-run medians were 155/152 ms for entry,
84/80 ms for session switching and 92/90 ms for streaming. Both runs made 87 requests across the same 17
endpoints. Evidence is in `node_modules/.cache/follow-up-cards/`.

Subagent transcripts (2026-12-02). The in-app browser opened a child transcript on an isolated OpenCode 2.4.2
backend, displayed its prompt and answer, and returned focus to its completion notice at `1/9` on Escape.
Browser tests cover nested navigation, unsent drafts, pagination, streamed text, renames, deletion, Retry
and closing a pending read before reopening the same child. All 743 Bun tests and 116 browser tests passed,
along with typecheck and both production builds. The source maps for each build included the child viewer and contained
zero app or desktop source modules. The running agent reported Ready at `1/9`.

Session import (2026-12-02). An isolated OpenCode 2.4.2 backend imported and re-exported 14 messages in order
in the selected directory and rejected a duplicate ID. Browser tests covered an unsent draft, invalid files,
a missing parent, and switching sessions during upload. All 743 Bun tests and 112 browser tests passed, along with
typecheck and the production build. The live Recent sessions picker displayed the import action.

Shared translations (2026-12-02). All 743 Bun tests and 109 browser tests passed, as did typecheck and the
production build. The production source maps contained zero app or desktop source modules. The language tests
kept an open picker, an unsent draft and a custom question answer across locale switches. The running agent
returned to English with its chart, empty composer and `1/9` counter after clearing the Chinese session search.

Directory request synchronization (2026-12-02). Overlapping permission and form reads completed in reverse
order and preserved the latest event payloads, including when a child and a directory-wide form shared an ID.
An empty refresh cleared old forms before an earlier response arrived. All 743 Bun tests and 107 browser
tests passed, along with typecheck and the default and browser-enabled builds. Both production bundles included
the compact request reader and contained zero app or desktop source modules. The live agent showed Ready,
the original chart and its `1/9` counter. Both processes stayed running.

PLM audio staging and workspace listings (2026-12-02). The browser fixture dropped an MP3 through the composer,
verified its binary request body and the insertion of the path returned by the file API. Directory fixtures covered lazy
expansion, refresh, preview, and return to the conversation. The live meeting tab retained its `3/9` counter and
idle recorder across folder expansion, refresh, and collapse. All 906 Bun tests and 109 browser tests passed,
along with typecheck and the standalone and shared builds. Both distributions' source maps contained zero app
or desktop sources.

Header controls and server error decoding (2026-12-02). Before and after the refactor, the browser fixture
measured Undo, Redo and Review at 30 × 30 px and New session at 34 × 30 px at both 390 px and 1280 px
viewport widths. It activated all four actions by keyboard. In the live agent, Escape returned focus to Review
and preserved the draft at `1/9`. Three formatter tests reproduced exceptions on the original code.
Malformed config and model details now display the available error message or the caller's fallback.

All 754 Bun tests and 107 browser tests passed, along with typecheck and both production builds. The source maps
contained zero app or desktop modules. Three-run medians before and after were 152/152 ms for entry, 75/82 ms for
switching and 92/90 ms for streaming. Both runs made 124 requests across the same 22 endpoints with matching
counts per endpoint. Logs and benchmarks are in `node_modules/.cache/header-errors/`.

Session copy and message pickers (2026-12-02). The browser fixture copied the active session ID and a recent row's
distinct project ID, title and session ID. Clipboard actions made zero API requests and preserved the draft.
A generated title was omitted, and a failed clipboard fallback showed the error toast. On the live agent, both
Copy submenus opened. Jump and Fork each matched a Chinese search and returned focus to the counter and composer
respectively on Escape. The session stayed Ready at `1/9`.

All 750 Bun tests, 106 component tests, typecheck and both production builds passed. Both distributions' source maps
contained zero app or desktop sources. Three-run production medians before and after were 149/146 ms for entry,
85/82 ms for session switching and 91/89 ms for streaming. Both runs made 87 requests across the same 17 endpoints.
Logs and benchmark results are in `node_modules/.cache/session-copy-picker/`.

Context usage and timestamps (2026-12-02). The production fixture showed a dash for Last Activity until the
streamed step reported usage, then displayed the step's start time. The header and dialog showed 26% usage and
$1.50 cost. Both three-run benchmarks made 87 requests across the same 17 endpoints, with matching counts per
endpoint. The live dialog showed both times one minute apart and returned focus to the ring on Escape at `1/9`.
All 748 Bun tests, 104 browser tests, typecheck and both builds passed. The production source maps contained
zero app or desktop modules. Evidence is in `node_modules/.cache/context-usage-parity/`.

Review read deadlines (2026-12-02). The production review, runtime and history fixture made the same 139
requests across 22 endpoints before and after, including four turn reads and 12 VCS comparisons. A stalled
branch comparison timed out and retried with the same base. The live review opened on the latest turn and
refreshed its empty result. Escape returned focus to the review button and, after the model picker, to the
empty composer with the chart visible at `1/9`. All 748 Bun tests, 104 component tests, typecheck and both
builds passed. Both builds had zero app or desktop sources in their maps. Evidence is in
`node_modules/.cache/review-parity/`.

Model manager disclosure (2026-12-02). Browser checks covered keyboard toggles, nested expansion after
clearing search, and changing visibility for a provider while one of its models was filtered out. All
18 measured triggers, chevrons, lists and switches kept their original positions and sizes. The live
deployment hid **Manage models** as configured and returned focus to the empty composer at `1/9` after Escape.
All 748 Bun tests, 104 browser tests, typecheck and both distribution builds passed. Production source maps
contained zero app or desktop modules. Evidence is in `node_modules/.cache/model-group-disclosure/`.

Session-tree routing (2026-12-02). Changing a known child's parent updated both pending dock requests and
sent one notification when the child entered the active tree. Deleting a branch removed its descendants
before the directory refresh completed. The browser fixture answered a child permission and grandchild
form at their own endpoints after one recent-session page read.

All 748 Bun tests, 103 browser tests, typecheck and both distribution builds passed. Their source maps
contained zero app or desktop modules. The runtime and nine-dialog history benchmark made the same
123 requests across 20 endpoints on both builds. The live tab returned focus to the empty composer after
Escape with the chart visible at `1/9`. Evidence is in `node_modules/.cache/request-tree/`.

Build isolation and session reads (2026-12-02). The original Tailwind scan included 843 app, 40 desktop
and 36 lab files. The standalone build and both shared renderer entries now scan zero files from those
trees. Each retains the UI, session UI and GUI plugin sources. The build fixture covers the shared theme's
explicit app HTML entry as well as directory scans and branch-specific utilities.

All 750 Bun tests, 103 browser tests, typecheck and both distribution builds passed. The original read
adapter returned decoded results in two tests where the owner or caller had just cancelled. The updated
adapter rejects both reads. Three-run production medians before and after were 141/145 ms for entry, 71/75 ms for switching
and 88/88 ms for streaming. The history and timeout/Retry scenarios made the same 123 requests across
20 endpoints. On the live agent, Escape closed the model picker and focused the empty composer with the
chart visible at `1/9`. Browser fixtures use the public session UI lab export. The updated quote and note
assertions also passed against the original production bundle. Evidence is in `node_modules/.cache/isolated-reads/`.

Queue previews and focus (2026-11-26). The production fixture reproduced focus loss on the original bundle.
With the change, an inbox refresh added a neighboring prompt and updated the focused row's preview and attachment
count. Its original Remove button kept focus, and Enter issued one DELETE for that row's inbox ID. The projection
test counted five attachments across a payload file, a saved reference, a quote, a note and a legacy browser note.
The live agent stayed Ready at `1/9` after opening and dismissing Follow-up behavior. Its API reported version
`0.0.0-dev-202611260512`.

All 746 Bun tests, 103 browser tests, typecheck and both production builds passed. Source maps contained zero
main-app or desktop modules. Three-run medians before and after were 182/188 ms for entry, 86/80 ms for
session switching and 92/90 ms for streaming. Both runs passed the nine-dialog history check and made the
same 108 requests by endpoint. Evidence is in `node_modules/.cache/queue-row-parity/`.

Pending follow-ups (2026-11-26). The production fixture reproduced the missing Pending label on the original
bundle. On the updated bundle it moved one prompt to the queue, returned it to the transcript, and deleted it
with three writes to the same inbox ID. The draft survived. Runtime tests cover delivery before and after a
Delete response, stale snapshots, and delayed admission events. The live session remained Ready at `1/9` and
its delivered message offered Copy message, Fork from here, and Undo.

All 745 Bun tests, 102 browser tests, typecheck and both production builds passed. Source maps contained zero
main-app or desktop modules. Three-run medians before and after were 174/178 ms for entry, 68/76 ms for
session switching and 87/89 ms for streaming. Both runs passed the nine-dialog history check and made the
same 108 requests by endpoint. Evidence is in `node_modules/.cache/pending-follow-ups/`.

Transcript attachment downloads (2026-11-24). The original production bundle rendered delivered and just-sent
files as inactive cards. The updated fixture downloaded the exact binary, zero-byte and pending UTF-8 payloads
using click, Enter and Space. It covered a comma in a quoted MIME parameter, a revoked blob URL, image preview
and draft retention. The live agent’s message picker returned focus to the `1/9` counter on Escape.

All 744 Bun tests, 101 browser tests, typecheck and both production builds passed. The updated source maps
contained zero main-app or desktop modules. Three-run medians before and after were 175/186 ms for entry,
83/90 ms for switching and 87/90 ms for streaming. Both runs made the same 125 requests by endpoint.
Evidence is in `node_modules/.cache/timeline-attachment-downloads/`.

Saved-session recovery and Jump search (2026-11-24). On the original production build, a 500 opened a draft
and a filename search missed a prompt with display text. Both regressions passed on the updated bundle. Retry
restored the conversation, draft text and attachment after a 500, a 404 naming another session and a mismatched
success response. A matching 404 opened the saved draft. The picker found card excerpts with zero file or
history reads. On the live agent, a Chinese search matched the prompt and Escape returned focus to **1/9**.

All 744 Bun tests, 98 browser tests, typecheck and both production builds passed. The updated source maps
contained zero main-app or desktop modules. Three-run medians before and after were 179/186 ms for entry,
75/88 ms for switching and 87/91 ms for streaming. Both benchmarks made the same 155 requests by endpoint,
including the history, scrolling and runtime Retry checks. Evidence is in `node_modules/.cache/recovery-jump/`.

Jump to message (2026-11-24). An 11-prompt production fixture searched the latest nine, jumped to the
oldest visible prompt and retained the draft across a viewport resize. It recorded zero extra message
reads. A second fixture found a match near the end of a multiline prompt and closed the picker on session
replacement. The live Chinese agent jumped to its prompt and returned to latest at `1/9`.
The scrolling benchmark now checks focus and sends Page Up to the focused viewport. The former
`tabindex="0"` assertion failed on both builds with the current shared `ScrollView`. Keyboard scrolling,
streaming while paused, session switching and nine-dialog Undo/Redo passed on both builds.
All 743 Bun tests, 95 browser tests, typecheck and both production builds passed. Both builds' source
maps contained zero main-app or desktop modules. Three-run medians before and after were 172/180 ms
for entry, 83/84 ms for switching and 91/90 ms for streaming. Both runs made the same 87 requests by
endpoint. Evidence is in `node_modules/.cache/jump-to-message/`.

Timeline model labels (2026-11-24). The original production build kept the raw ID after the catalog loaded.
The updated build showed the catalog name, the recorded variant and both speed-change notices. Unknown
models retained their IDs, and switching back to a session with an empty catalog restored its fallback labels.
The fixture counted one provider read and one model read for the activation. The live agent showed matching
model names in the transcript and picker at `1/9`. All 743 Bun tests, 93 browser tests, typecheck and both
production builds passed. Both builds’ source maps contained zero main-app or desktop modules. Three-run
medians before and after were 176/182 ms for entry, 82/82 ms for switching and 91/88 ms for streaming.
Both benchmarks made the same 87 requests by endpoint. Evidence is in `node_modules/.cache/timeline-model-catalog/`.

Live shell output and changed files (2026-11-24). Two production browser tests reproduced missing direct
and background shell output on the original build. Both passed on the updated build, and expanding a
saved transcript made zero shell requests. Runtime tests covered stale inventory, reconnect and cancellation
on rapid directory changes. The changed-files tests covered eviction and retry within the nine-dialog window.
All 743 Bun tests, 92 browser tests, typecheck and both production builds passed. The live session showed Ready
at `1/9`. Source maps from both builds contained zero main-app or desktop modules. Three-run medians before
and after were 181/176 ms for entry, 74/83 ms for switching and 91/91 ms for streaming. The benchmark made
the same 103 requests by endpoint, including four turn diffs and 12 review reads.
Evidence is in `node_modules/.cache/shell-turn-parity/`.

Timeline message cards (2026-11-24). Both new browser cases reproduced the missing cards on the original
production build and passed on the updated build. The fixture showed quotes and notes on a prompt with empty
display text, and a server-file reference beside an inline attachment with zero file reads. The live session
showed Ready at `1/9` with its chart and composer available. All 743 Bun tests, 90 browser tests, typecheck and
both production builds passed. Three-run medians before and after were 176/171 ms for entry, 72/71 ms for session
switching and 91/92 ms for streaming. The 87 requests matched by endpoint. Both updated builds' source maps
contained zero main-app or desktop sources. Evidence is in `node_modules/.cache/timeline-cards/`.

Question and tool expansion validation (2026-11-23). Two browser regressions reproduced the loss of an explicitly
checked option on the original dock. Both passed after the refactor. The original and updated controllers also
agreed on selection, focus, progress and replies across 24,000 interactions with distinct option and custom values.
The session fixture verified independent shell and edit defaults, manual patch disclosure and persistence after
reload. The live Chinese menu toggled both settings and returned to its original values at `1/9`.
All 742 Bun tests, 88 browser tests, typecheck and both production builds passed. Before/after three-run medians
were 157/171 ms for entry, 69/63 ms for switching and 88/90 ms for streaming. Per-endpoint counts matched across
87 requests in each build. Both updated builds’ source maps contained zero main-app or desktop sources.
Evidence is in `node_modules/.cache/question-timeline/`.

Eight-commit browser verification (2026-11-23). On the live agent, recent sessions expanded from 12 to 24,
title search returned two matches, and scrolling up then choosing Jump to latest resumed the timeline.
The fork picker, model and variant menus, and review refresh also worked. An isolated production session
accepted a conditional MCP reply, promoted a queued message, restored a queued file with Undo, switched
model and variant, and forked from a delivered prompt with draft replacement confirmation.

Reselecting the restored JSON file produced two attachment cards on the committed build. The fix retained
one card and the original draft across reload, including when the picker supplied a different MIME header.
The browser suite also reproduced and verified the fix for random attachment IDs without SubtleCrypto.
Changed bytes and renamed copies stayed independently attachable. All 741 Bun tests, 86 browser component
tests, typecheck and both builds passed. The production timeline, history, runtime and review checks made the
same 97 requests before and after, including 12 VCS reads. Evidence is in `node_modules/.cache/eight-commit-browser/`.

Inline attachment validation (2026-11-23). The production fixture counted two full reads of a source file
before the refactor and one afterward. Both builds preserved attachment bytes and IDs across reload for
empty, Unicode and binary files, including MIME parameters with commas, the fallback decoder and browsers
without SubtleCrypto. Cancelling an in-flight hash discarded that attachment and preserved the next file and
draft. Escape returned focus to the attachment menu trigger on the live agent at `1/9`. All 740 Bun tests,
86 browser component tests, typecheck and both production builds passed. The three-run benchmarks made the
same 87 requests. Both updated source maps included the shared decoder and zero main-app or desktop modules.
Evidence is in `node_modules/.cache/inline-draft-attachments/`.

Pending-inbox validation (2026-11-23). All 36 reactive runtime tests passed against the original and refactored
implementations. Both production builds passed the same five queue and prompt-retry scenarios. In the queue fixture,
Send moved one prompt into the transcript and Undo restored another to the draft while an inbox read was stalled.
Releasing that read and completing the next refresh preserved both actions. The live follow-up menu opened and
dismissed at `1/9`. All 740 Bun tests, 81 browser component tests, typecheck and both build configurations passed.
The history and runtime Retry fixtures also passed. Three-run medians before and after were 177/178 ms for entry,
67/70 ms for session switching and 90/89 ms for streaming. Both runs made the same 87 requests. Neither updated
build's source maps included main-app or desktop modules. Evidence is in `node_modules/.cache/pending-receipts/`.

Recent-session search validation (2026-11-23). All 25 page-loader and query tests passed against both versions.
Both production builds of the picker kept a separate exact match alongside 12 title matches, then appended a
fourteenth row on Load more with one exact lookup in total. On the live agent, Load more expanded 12 rows to 24,
title search returned two matches and Escape restored focus to the trigger. All 740 Bun tests, 80 browser component
tests, typecheck and both build configurations passed. The three-run medians before and after were 199/185 ms
for entry, 69/68 ms for switching and 87/90 ms for streaming, with the same 87 requests. Only the two local
search modules changed in the browser build's mapped sources. Evidence is in `node_modules/.cache/compact-parity/`.

Review event routing validation (2026-11-23). All 22 review model tests passed against both implementations.
Fake-clock checks covered the 99/100 ms boundary in working-tree, branch and committed comparisons, including
POSIX, Windows drive and UNC directories. In the production browser fixture, three file events produced one
working-tree refresh. Both builds issued the same 12 VCS comparisons and four turn-diff reads. The live review
also refreshed and closed at `1/9`. All 738 Bun tests, 79 browser component tests, typecheck and both production
builds passed. Both updated builds' source maps contained zero main-app or desktop modules. Evidence is in
`node_modules/.cache/review-event-routing/`.

Model-selection validation (2026-11-23). The original and refactored resolvers agreed on 1,176 catalog defaults
and 6,384 scoped model and variant combinations, including ambiguous legacy IDs and unavailable models. The
production browser fixture passed on both builds for model switching from budget notices and retrying a prompt
while the catalog loads. On the live agent, filtering kept the selected model and Escape restored composer focus
at `1/9`. All 734 Bun tests, 79 browser component tests, typecheck and both production builds passed.
Both updated builds' source maps contained zero main-app or desktop modules. Evidence is in
`node_modules/.cache/model-selection-parity/`.

Timeline pause/resume validation (2026-11-23). The extracted rules matched the original scroll action and jump
visibility across 2,592 combinations of reader input, pause state and viewport geometry. The production fixture
passed on both builds for reflow, streaming while paused, wheel, keyboard, scrollbar drag, text selection and
session switching. Its drag now waits for the scrollbar thumb to settle after streaming. The live agent showed
**Jump to latest** after Page Up and returned to the end at `1/9`.

All 732 Bun tests, 79 browser tests, typecheck and both production builds passed. The three-run medians before
and after were 177/185 ms for entry, 70/69 ms for session switching and 90/88 ms for streaming. Both runs
made the same 87 requests. Both updated builds' source maps contained zero main-app or desktop modules.
Evidence is in `node_modules/.cache/timeline-follow/`.

MCP form refactor validation (2026-11-23). The original and refactored controllers produced the same visible
fields, completeness and typed answers after 480 edits. The production routing fixture covered child and
directory-wide forms, keyboard submission, dismissal and retry. All 728 Bun tests, 79 browser tests, typecheck
and the production build passed. Evidence is in `node_modules/.cache/mcp-form-refactor/`.

Fork command validation (2026-11-23). All 727 Bun tests, 79 browser tests, typecheck and both production builds
passed. The original build lacked the fork command in the composer menu. Eight fork scenarios passed against
the updated production bundle, including search within the nine-dialog window, attachment-only prompts, pending
and reverted rows, draft protection, and dispatch to a server-defined `/fork` with arguments. On the running
agent, Escape returned focus to the composer at `1/9`. Both live processes stayed running.

Three-run production medians before and after were 176/183 ms for entry, 69/69 ms for session switching and
87/91 ms for streaming. Both runs made 87 requests with matching endpoint counts. Both updated builds’ source
maps contained zero main-app or desktop source modules. Evidence is in `node_modules/.cache/fork-command/`.

Prompt retry and budget notice validation (2026-11-22). All 725 Bun tests, 76 browser tests, typecheck and
both production builds passed. The original build issued a fresh ID after a lost acknowledgement and lacked
the budget notice action. Five production browser cases passed on the updated build. They covered manual
resend before and after reload, local confirmation of an already delivered prompt, a retry before the model
catalog loaded, and both notice actions. The live agent returned focus to the composer on Escape and retained
its draft, model and `1/9` counter. Both live processes stayed running.

Three-run production medians before and after were 176/187 ms for entry, 68/72 ms for switching and 87/92 ms
for streaming. Each run of the suite made 87 requests with identical per-endpoint counts. Both updated builds'
source maps contained zero app or desktop source modules. Logs and benchmarks are in
`node_modules/.cache/retry-budget/`.

Markdown validation (2026-11-22). All 710 Bun tests, 71 browser tests, typecheck and both production builds
passed. The workspace image decoded to 96 pixels wide in the updated production fixture and zero on the original
build. Switching sessions cancelled a pending SVG read and displayed the new session’s image at the same path.
The fixture checked the wrap setting across reload and a single block’s override. After one page refresh during
development, the live agent picked up a Chinese label edit, toggled wrapping and returned to its original setting
at `1/9`. Both app and backend processes stayed running.

Three-run production medians before and after were 178/181 ms for entry, 69/69 ms for switching and 93/92 ms
for streaming. Endpoint counts matched across all 87 requests. Both output bundles contained zero app or desktop
source modules. Logs, benchmark results and the live menu screenshot are in `node_modules/.cache/markdown-parity/`.

Changed-files validation (2026-11-22). All 705 Bun tests and 69 browser tests passed, along with typecheck
and the default and browser-enabled builds. An 11-prompt fixture requested only the completed visible turn
with changed files, retried a failed read, expanded the patch and restored the preference on reload.
Driver tests cover a replacement idle marker, timeout and navigation during retry. A settings module update
exposed a context identity error in the live tab. After separating the context and refreshing the tab, another
settings update allowed the preference to toggle in Chinese and return to its original value at `1/9`.
Five-run production medians before and after were 167/169 ms for entry, 69/70 ms for switching and 92/91 ms
for streaming. Both builds made 145 requests with identical endpoint counts. Production source maps contained
zero app or desktop source modules. Evidence is in `node_modules/.cache/turn-diffs/`.

Fork and reconnect validation (2026-11-22). The original code failed the missed-permission and duplicate-notification
regressions. All 704 Bun tests, 68 browser tests, typecheck and both production builds passed. The browser
fixture recovered a child permission after reconnect. Forking from the oldest of nine visible
prompts in an 11-turn source restored its mention and attachment, then hydrated the two earlier turns on Retry.
Draft cancellation, edits during creation, a second message action, navigation and timeout all exercised the real
message menu. The live agent retained its draft after cancellation and returned to an empty composer at `1/9` after
the temporary test text was cleared. The browser page was refreshed during verification. Both processes stayed up.

Three-run production medians before and after were 162/173 ms for entry, 68/58 ms for switching and 91/92 ms
for streaming. The standard heartbeat fixture made 87 requests in each build. Repeating the comparison with a
server greeting on each connection added six permission-list reads across six connections (105 to 111 total
requests). All other endpoint counts matched. The browser-enabled production source maps contained zero
modules from the main app or desktop. Both full component runs passed. Build logs, test output, benchmarks
and the live confirmation screenshot are in `node_modules/.cache/reconnect-fork/`.

Event stream recovery validation (2026-11-21). Closing the live SSE reader reproduced a permanent disconnect
on the original implementation. A Vite update also reproduced a SessionCommands context mismatch that disposed
the active session. After the fixes, a stream-module hot update reattached the session. Holding its next SSE
fetch before it reached the server allowed a real MCP peer to create a directory-wide form during the gap.
On release, the tab fetched the pending form and submitted its typed answer, then dismissed a second live request.
Both writes returned HTTP 204, the peer received `accept` and `cancel`, and the document time origin and both
process IDs matched their original values. All 701 Bun tests, 63 browser tests, typecheck and both production
builds passed. Three-run medians before and after were 169/181 ms for entry, 66/62 ms for switching and
92/89 ms for streaming. Evidence is in `node_modules/.cache/mcp-elicitation/reconnect/`.

MCP input dock validation (2026-11-21). All 699 Bun tests, 63 browser tests, typecheck and both production builds
passed. The browser fixture dismissed an active-session request, retried a grandchild's typed reply and acknowledged
a directory-wide URL request. Unit coverage checks directory isolation and stale events. Three-run production medians
before and after were 167/174 ms for entry, 73/68 ms for switching and 91/92 ms for streaming. Both suites made
87 requests. The live session showed Ready at `1/9`. Evidence is in `node_modules/.cache/mcp-elicitation/`.

Directory matching validation (2026-11-21). The original loader dropped Windows drive, UNC and trailing-slash
matches. All 697 Bun tests, 63 browser tests, typecheck and both production builds passed after the change.
On the running agent, cancelling Rename for a recent row returned focus to Recent sessions at `1/9`.
Three-run production medians before and after were 168/171 ms for entry, 67/68 ms for switching and 90/91 ms
for streaming. Each run of the benchmark suite made 87 requests with identical per-endpoint counts.
Evidence is in `node_modules/.cache/directory-parity/`.

Timeline streaming validation (2026-11-21). The identity regression reproduced on the original mapping. All
693 Bun tests, 62 browser tests, typecheck and both production builds passed. The browser fixture streamed a
report URL across two updates and kept the earlier chart instance and its expanded source. On the running agent,
opening and closing the chart source restored its controls at `1/9`. Three-run production medians before and after
were 172/166 ms for entry, 67/69 ms for switching and 122/91 ms for streaming. History and scroll checks passed,
and both runs made the same 139 requests across the same endpoints. Evidence is in
`node_modules/.cache/timeline-projection/`.

Session action refactor validation (2026-11-21). All 692 Bun tests, 61 browser tests, typecheck and both
production builds passed. Browser fixtures covered early rename acknowledgement, a competing title during a
save, and retry after a delete response named the wrong session. The live agent returned focus to the header
after cancelling Rename and to Recent sessions after cancelling a row deletion. Production source maps contained
no main-app modules. Across six runs per build, median entry, switch and streaming times went from 179, 72 and
149 ms to 187, 71 and 121 ms respectively. Per-endpoint request counts matched in both three-run comparisons.
Evidence is in `node_modules/.cache/session-action-refactor/`.

Child request routing validation (2026-11-21). The original production build missed a child's permission beyond
the first 12 recent sessions. With the fix, the browser fixture answered that permission and a grandchild's
question at their respective session endpoints after a single recent-session page read. All 690 Bun tests,
58 browser tests, typecheck and both production builds passed. The live agent returned to its composer at
`1/9` after dismissing Recent sessions. Three-run production medians before and after were 165/172 ms for
entry, 64/71 ms for switching and 122/119 ms for streaming. Per-endpoint request counts matched.
Evidence is in `node_modules/.cache/request-ancestry/`.

Session actions validation (2026-11-19). All 689 Bun tests, 57 browser tests, typecheck and both production
builds passed. The browser fixture exercised row and header actions, rename retry, delete cancellation and timeout,
event acknowledgement before HTTP, navigation after deletion, draft retention and JSON downloads. Live Playwright
on port 4777 verified the recent-row context menu, cancellation, focus return and the context export control with
zero API writes or page errors. Three-run production medians before and after were 169/167 ms for entry, 63/57 ms
for switching and 173/176 ms for streaming. Evidence is in `node_modules/.cache/context-export/`.

Recent-session validation (2026-11-18). The original picker stayed on Loading after a simulated deadline, and an
older background response could replace a newer child-session list. All 689 Bun tests and 52 component tests pass
with the fix, along with typecheck and the default and browser-enabled builds. The picker fixture verified that
Retry appended the next page and kept the highlighted row. Live Playwright verified search, Escape and reopening
against the running app after in-app tab selection timed out. All three list reads returned HTTP 200.
Three-run production medians before and after were 156/169 ms for entry, 62/58 ms for session switching and
173/178 ms for streaming. Request counts matched. Evidence is in `node_modules/.cache/recent-sessions-parity/`.

Nine-dialog history validation (2026-11-18). The runtime regression reproduced `3/9` before the change and
verified `9/9` after one older-page read. All 684 Bun tests, typecheck and both production builds passed.
The production fixture passed Undo, Redo and recovery after a stalled read. The open browser still showed `1/9`
with both live processes running. The component suite passed 50 of 51 tests. The chart source Copy click failed
at the same assertion in an isolated checkout of the original code. Three-run production medians before and after
were 185/181 ms for entry, 66/67 ms for switching and 172/179 ms for streaming. Evidence is in
`node_modules/.cache/nine-dialog-history/`.

Permission notification validation (2026-11-18). Eight delayed-delivery regressions reproduced against the original
implementation and pass with the refactor. All 683 Bun tests, typecheck and the production build passed. The component
suite passed 50 of 51 tests. The attachment menu focus case failed at the same assertion in the original checkout.
Three-run production medians before and after were 185/186 ms for entry, 66/71 ms for session switching and
169/126 ms for streaming. After in-app browser access timed out, live Playwright verified that activating a recent
session returned HTTP 200 for its permission list, showed `1/9`, and let the recent-session picker dismiss with Escape.
The smoke check recorded no page errors, failed API responses or API writes. Both live processes stayed running.
Logs and screenshots are in ignored `node_modules/.cache/permission-notifications/`.

Mention-search validation (2026-11-17): 670 Bun tests, typecheck, the production build and all 51 component tests
passed. New regressions failed against the original code for delayed local filtering and caller cancellation.
Machine/driver coverage checks debounce replacement, all completion paths, owner/source changes, same-query
reopening, ignored aborts and cleanup. Browser fixtures cover immediate local rows, stale-file exclusion, Escape
cancellation, fresh reopening and timeout recovery with retained draft/focus. Live Playwright against the existing
dev server verified skill/file completion, Escape, same-query search and session switching, retaining `1/9`, with
no page errors, failed API responses or API writes. An initial `README` search returned no matches; a `.` search
returned one file and completed successfully. IAB selection timed out; neither app nor backend was restarted.
Logs, baseline failures, browser screenshots and live results are in ignored `node_modules/.cache/mention-parity/`.

Presence/menu lifecycle validation (2026-11-16): 663 Bun tests, typecheck, the production build and all 48 component
tests passed. Isolated original-driver checks reproduced an exit stuck in `hiding` without its completion event
and a deferred model selection committing after the picker reopened. Machine/driver coverage checks deadlines,
stale attempts, owner changes, cancellation and disposal. Browser fixtures cover the existing CSS dropzone exit,
reduced motion, picker ownership changes and synchronous file-chooser admission; a delayed file completion retains
a reopened attachment menu's focus. Live IAB model search/navigation, Escape focus return and attachment-menu
dismissal passed with no page errors, retaining the original conversation and `1/9`. IAB needed one page refresh
after hot reload; neither app nor backend process was restarted. Evidence is in ignored
`node_modules/.cache/lifecycle-parity/` artifacts.

Composer ownership validation (2026-11-16): 640 Bun tests, typecheck, the production build and all 43 component
tests passed. Isolated focus regressions fail against the original controller and pass against the refactor.
Browser fixtures cover edited history recall, attachment restoration, same-session replacement, switching away and
back, persisted mode and stale focus. Live Playwright checks against the existing dev server passed history recall,
model-picker focus/draft retention, command dismissal and session navigation, returning to `1/9`, with no page
errors, failed API responses or API writes. IAB tab selection timed out twice. Neither app nor backend was restarted.
Logs, the isolated baseline loader and screenshots are in ignored `node_modules/.cache/composer-parity/` artifacts.

Attachment lifecycle validation (2026-11-15): 627 Bun tests, typecheck, the browser-enabled production build and
all 40 component tests passed. An isolated late-read regression failed against the original attachment controller
and passed against the refactor. Three-run production medians before/after were 169/162 ms for entry, 58/57 ms for
session switching and 173/173 ms for streaming; the final run also passed UI and runtime timeout/Retry checks.
One intervening UI verification run timed out waiting for a skill suggestion. A diagnostic run confirmed successful
catalog responses, and both diagnostic and unmodified reruns passed without production changes.
IAB access timed out. Live Playwright checks against the existing dev server verified the preparation indicator,
send blocking, cancel focus, ignored late reads, a fresh attachment, model-picker dismissal and draft cleanup,
with no page errors or API writes. Neither app nor backend was restarted. Logs, benchmark JSON and screenshots
are in ignored `node_modules/.cache/attachment-lifecycle/` artifacts.

For session/timeline changes, compare production benchmarks:

```sh
VITE_OPENCODE_7777_ACTIVATE_IN_ELECTRON_ONLY=false bun run build
BENCH_RUNS=3 bun run bench:runtime
```

Transport refactor validation (2026-11-14): 601 Bun tests, typecheck and the browser-enabled production build passed.
Three-run benchmark medians before/after were 162/163 ms for entry, 63/67 ms for session switching and 172/174 ms
for streaming. The after run also passed `BENCH_VERIFY_REVIEW=true`, including timeout and retry checks.
Live Playwright verification against the existing dev server passed model-picker loading, recent-session navigation
and review reads with no page errors. IAB automation timed out; neither the app nor the backend was restarted.
Logs, benchmark JSON and screenshots are kept in ignored `node_modules/.cache/request-queue-*` artifacts.

Runtime lifecycle validation (2026-11-14): 616 Bun tests, typecheck, the browser-enabled production build and
all 37 component tests passed. Three-run production medians were 161 ms entry, 62 ms switching and 174 ms
streaming, against the 166/58/173 ms baseline. Review, timeline interaction and runtime timeout/Retry fixture
checks passed, including draft retention and recovery to `9/9`. Live Playwright checks exercised models, recent
sessions and review without page errors or API writes. After browser access was enabled, IAB model search and
Escape dismissal passed on the existing chart/table conversation, retaining `1/9` and composer focus. Neither
app nor backend was restarted. Evidence is in ignored `node_modules/.cache/parity-*` artifacts.

Optional checks include `BENCH_VERIFY_HISTORY=true`, `BENCH_VERIFY_RUNTIME=true`, `BENCH_VERIFY_CONTEXT=true`,
`BENCH_VERIFY_REVIEW=true` and `BENCH_VERIFY_UI=true`. Use `BENCH_BROWSER`, `BENCH_DIST` and `BENCH_OUTPUT` to
override the defaults.
`BENCH_VERIFY_HISTORY=true` reopens a staged history, checks the exact nine visible turns, and exercises
Undo and Redo through the header while checking the composer draft.
`BENCH_VERIFY_REVIEW=true` checks that a stalled branch comparison times out and can be retried with the same base.
`BENCH_VERIFY_UI=true` also checks the 38 px initial-follow gap. The fixture briefly enlarges the viewport,
reads its clamped offset and restores its height before the scroll event arrives. It checks following on activation,
after **Jump to latest** and after switching sessions, alongside wheel, keyboard, scrollbar and text-selection behavior.

`BENCH_VERIFY_RUNTIME=true` stalls a production activation read, advances its deadline, and verifies Retry,
retained draft text, successful history recovery and the restored `9/9` counter against the deterministic fixture.

Context focus-return validation (2026-11-14): the existing production context keeper reproduced the command-menu
then ring-open regression before the fix. The compact dialog adapter now accepts an explicit opener and restores
it through the public Dialog close-focus hook, guarded against replacement dialogs and retired runtimes. Command
opens retain shared editor/caret restoration. Context, review, timeline and runtime Retry checks all passed together;
three-run medians were 162 ms entry, 60 ms switching and 175 ms streaming. IAB verified command/Escape return to
the editor, pointer/Escape and keyboard/Close return to the ring, and retention of the unsent draft and `1/9` counter.
The test draft was cleared afterward. The app and backend remained running. Evidence is in ignored
`node_modules/.cache/context-focus-*` artifacts.
