# Code Layout Parity Review

## Repository boundaries

7777 is an independent Git repository. Use `packages/thape-web/app` and `packages/desktop-electron` as design references only.
See [component ownership and reuse](../AGENTS.md#ui-component-ownership-and-reuse) for the rules on adding
or moving code and the [README parity review](../README.md#code-layout-parity-review) for detailed contracts.

## Shared and local boundaries

| Public package | Reused responsibility |
| --- | --- |
| `@opencode/client` | Data, catalogs, APIs, transport types and context-usage selection |
| `@opencode/session-ui` | Timeline, attachment/comment cards, line-selection types, `DockPrompt`, `SessionReview`, context viewers |
| `@opencode/gui-plugins` | Display-only context ring |
| `@opencode/ui`, `@opencode/util` | Controls, typeahead navigation, tooltips, image previews, touch visibility, scrolling, i18n, paths and titles |

Timeline charts opt into `@opencode/session-ui/markdown-echarts` through `MarkdownCodeBlocks`.
Shared Markdown owns fence completion, source copying and block disposal. The chart adapter owns ECharts options,
controls and resizing in timeline text parts. The renderer supplies translated labels.
The shared renderer also applies the saved code-wrap preference and owns image loading, cancellation and URL cleanup.
Nexus uses `server/outputs.ts` for local Markdown images, with the same runner binding and path checks as file downloads.
`runtime/i18n/language-context.ts` keeps the language provider stable when translation labels reload during development.
`session/timeline/turn-timeline.tsx` uses the public projection helper to supply stable messages to
`SessionTimeline`. It switches renderers only when entering or leaving timeline detail mode. A text delta updates
Chinese-parenthesized URL formatting for the affected assistant text part while preserving the source text.

`settings/timeline-detail.tsx` uses presets and categories from `@opencode/session-ui/timeline/detail`.
`settings/model.tsx` keeps the optional configuration separate from the original reasoning and tool preferences.
`nexus/transcript.tsx` applies it to live reasoning, notices and child links in chats and read-only transcripts.
`nexus/activity.tsx` reads rounds when the reader opens **Tools and activity**. It groups adjacent calls in order
and keeps errors and requests for input separate. The public `@opencode/ui/collapsible` owns disclosure lifetimes
for nested activity and on-demand reviews. Detail reads mount and dispose with the shared content.

The session header and recent-session menus share the title regeneration action and its scoped attempt machine.
The Nexus bridge runs a raw title request in a temporary side conversation and saves the result using the source
conversation’s lock version.

The session header uses `@opencode/ui/icon-button` for New session and the desktop Browser toggle.
Jump and Fork share prompt preparation and the public search list through `session/commands/message-picker.tsx`. The local Jump search
finds snippets in delivered prompts and their cards. Fork uses Nexus turn and variant IDs for completed turns.
The same delivered prompts drive keyboard navigation through `session/timeline/{navigation-keys,cursor,cursor-machine}.ts`.
The queue panel machine reads the Nexus input IDs that the sortable list also uses as row keys.
`session/timeline/search-controller.ts` scopes Find to each transcript's viewport. `context/messages.tsx`
counts loaded messages and renders raw turns with shared sticky headers. `session/composer/todos.ts`
maps the active run's tool tasks from `server/nexus.ts` to composer progress.
`composer/card-comment-machine.ts` owns unsaved quote and file edits. The Nexus controller persists each saved
comment and consumes only the submitted card versions when delivery succeeds.

Composer conversion, edits and offsets live in `composer/{prompt,prompt-parts}.ts`. Draft restoration, DOM parsing
and history share one text/mention builder; DOM clipboard and caret behavior stay in `composer/editor/dom.ts`.
Editor DOM synchronization follows `composer/editor/{dom,machine}.ts`: matching text and mentions retain their
nodes during attachment-only updates, preserving the caret and native undo/redo. In-place store edits remain
reactive; local blank-line echoes and later explicit clears are separate transitions. Compact mention metadata
refreshes without replacing matching nodes. The rendered contract lives in `component-tests/composer.spec.ts`.
The shared `createAutoScroll` hook owns timeline pinning on content and viewport resize. The local interaction adapter uses `session/timeline/machine.ts` to
distinguish an initial layout adjustment from reader input and tracks jump-button visibility while paused.
The README documents the local runtime/cache, desktop schemas, request widgets, context details and dialog lifecycle.
`QuestionPrompt` and `SessionPermissionDock` stay package-local; only their shell and styles come from `session-ui`.
The retained question widget uses `session/requests/question-machine.ts` for ordered answer transitions and reply
construction. Checked options and custom text remain independent, and matching values appear once in replies.
`question-state.ts` runs request-local focus and reply effects, while `question-keys.ts` maps compact keyboard shortcuts.
Composer conversation suggestions use `composer/suggestions/catalog-compact.ts` for ranking and labels.
`composer/client-slash-command.ts` resolves the session screen’s local commands for suggestions, Send and Send now.
`session/commands/session-commands.ts` binds them to the Nexus selection and the mounted Run settings picker.
`draft-confirmation.tsx` scopes replacement to the current draft. `session/revert.ts` uses the existing
`session/fork.ts` request and a selection-scoped return path because Nexus has no staged revert API.
`component-tests/session-commands.spec.ts` covers confirmation, focus, draft recovery and fork failures.
`session/commands/compact.ts` follows the Nexus turn returned by the bridge. Streamed summaries supersede older
snapshots through the same turn revision check as replies. Attachment IDs reuse public
`@opencode/util/uuid`, including insecure-origin handling, instead of a duplicate compact helper.
Suggestion, model and recent-session popups reuse public `@opencode/ui/menu-scroll`, following the main app's
menu-scroll boundary. Local adapters retain height limits, viewport padding, keyboard reveal and search behavior.
The composer editor keeps native scrolling; the timeline retains `ScrollView` for its custom thumb and keyboard navigation.
Nexus supplies conversation suggestions from the workspace bridge. Composer browser tests supply local
fixtures for the remaining OpenCode catalog behaviors.
The retained composer suggestions and recent-session picker use shared `createTypeahead`. The composer supplies only
selectable rows and retains its compact shortcut mapping, IME handling, query resets, focus and draft effects.
Its local suggestion machine no longer duplicates active-row state or wrapping; rendered keyboard, catalog-refresh
and command-menu contracts live in `component-tests/composer.spec.ts`.
Mention search follows `composer/editor/mention-search-machine.ts` and `mention-search.ts`. Each editor search
debounces for 150 ms and has ten seconds to read and decode its results. Attempt and owner checks reject late
responses. The production editor searches Nexus conversation titles and public UUIDs. File search stays disabled.
`composer/model.ts` reads active root pages or looks up a UUID directly. `composer/session-match.ts` handles
consecutive title prefixes and UUID boundaries. Drafts, history and queued edits preserve session references.
The Nexus text body uses explicit UUID tokens. `session/session-reference-menu.tsx` shares copy actions across
the composer, conversation and read-only transcripts. The component tests exercise these paths with the Nexus bridge.
Composer mode and history recall follow local `composer/suggestions/machine.ts` and
`composer/editor/interaction.ts` boundaries. The persisted draft is the sole mode owner. Pure transitions own
idle/browsing history, entry selection and restoration; one immutable signal snapshot replaces store merges.
The driver retains DOM checks, metadata, cloning and caret placement. Shift+Up opens the searchable history
list. The Nexus history button also opens it over a draft. The editor and search field expose the active option
in the listbox to screen readers. Plain Up and Down retain their recall behavior after an edit.
Session and draft-scope changes retire recall, including same-session replacements without attachment configuration. Commands, history, model dismissal and attachments
share one cancellable focus frame with editor/session/scope checks; typing and disposal retire pending callbacks.
Existing shortcuts, attachment restoration, shell gates and persisted formats are preserved.
Run settings lists Nexus member model references. `management/providers.tsx` uses `@opencode/ui/model-search`
for provider names and IDs. Authorization and cost-limit links use the shared `ExternalLink` component.
The language adapter reuses the public UI template formatter and parameter type for ordinary, plural and synchronous
translations. `runtime/i18n/language.tsx` also owns `UiI18nBridge`, following the main app's language boundary;
`app.tsx` only composes providers. Compact locale detection, storage and eager English/Chinese dictionaries stay local.

Recent-session loading follows `home/sessions/{index,queries,load-machine,search-machine}.ts` and the main app's 30-second deadline.
The search machine filters Nexus pages by title or ID and deduplicates results. The loader enforces one deadline per visible page.
The query driver owns search debounce and cancellation. The load machine keeps the query, visible rows and cursor
for **Retry**, and rejects late responses after a timeout, close or query replacement.

Attachment preparation follows local `composer/attachments/{preparation-machine,preparation}.ts`, using the main
app's upload machine/driver separation without adopting server uploads or a global upload service. Picker, paste,
drop and input gestures capture draft ownership before work begins. Reset/restoration, navigation and disposal
retire pending reads; completed files and ordinary edits retain the existing compact draft rules. A 60-second
inactivity deadline begins after selection and renews after each processed file. Send and alternate delivery wait
for all preparation, with a public `Loader` and cancellation control; typing and Stop remain available. Native
picker tokens are released once, even for late selections, and cleanup does not block sending. Inline formats,
filtering, duplicate detection, RPC schemas and persistence stay local and unchanged. Tests cover stale results,
partial failures, cancellation, timeout/retry, send admission, caret preservation and native undo/redo.

The compact composer uses `@opencode/ui/motion/presence` for drag-and-drop feedback and alternate delivery controls.
The shared lifecycle retains outgoing values and observes reduced motion. The CSS exit falls back to its computed
duration plus 50 ms of grace, using a 250 ms base for animations with no duration. Reappearance, identity or
element changes, and disposal retire the previous exit.

The compact-only `shell/commands/menu-dismiss{,-machine}.ts` retains attachment-menu close ownership:
detach, retain the existing two-frame focus delay, then act once, with a 600 ms deadline.
Gesture-time captures prevent late attachment completion from acquiring a newer opening. Reopening, draft/session
replacement and disposal cancel stale callbacks. The obsolete OpenCode model picker remains removed.
Native/browser pickers open and the Add menu closes in the selection gesture, so an immediate keyboard reopen
starts a fresh opening. These implementations use existing public UI motion and control APIs, with no
parent-package edits, app-source imports or new shared exports.

## Remaining compact responsibilities

- Embedding controls, `current/9`, model configuration, tab keys, welcome, local assets and paged recent-session search.
- The runtime/cache lifecycle documented in README: nine-dialog hydration, snapshot retention and receipt acknowledgement.
- Persisted formats, inline URLs, comments, undo/redo, request routing and suggestion filtering, keys and sizing.
  Queue edits preserve the ordinary draft and update the reviewed Nexus input in place.
  The pointer and keyboard queue controls use the native Nexus exact-set reorder operation.
  Nexus question drafts are scoped to the connection, conversation, run and task. The decision dock owns collapse
  and keyboard handling for typed fields.
- Scroll pause/resume; source model defaults, visibility and scoped choices; review lifecycle,
  three context lines, bounded patches and 100 ms file-event coalescing.

The history range displays recorded answer patches and supports follow-up line comments.
Credentials, staged-only review, docking, terminal, summary panels,
browser, remote servers and extension hosting require a product decision. Nexus input edits keep their
delivery mode. Public review APIs lack staged-only/end-revision diffs and GUI host contexts.

## Validation

Run the standard checks from this repository.

```sh
bun test
bun run typecheck
bun run build
```

For UI changes, run `bun run test:components` and verify the affected interaction in the existing Nexus tab
without restarting the app or server. For shared builds, run `bun run build:shared` with the sibling checkout
present. Check generated source maps for accidental inclusion of app or desktop sources.
For activity and review changes, check that collapse cancels a detail read, reopening starts a fresh read, and
conversation refreshes preserve manual expansion. Verify keyboard activation of the desktop Browser toggle and
focus return after dismissing the message picker.
Keep local evidence in ignored `node_modules/.cache/`.

For the earlier compact-app review and verification results, run `git show 275486f9:docs/code_parity.md`.
