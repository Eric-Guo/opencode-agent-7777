# @opencode/plm-meeting

This is the `plm-meeting` branch of the same repository as the sibling `7777` checkout. It builds its own
SolidJS/Vite renderer, including the recorder control and transcription flow.

## Meeting renderer

- `bun run build` builds this checkout into its own `dist/`. The build safely removes a legacy link to `../7777/dist`.
- `bun dev` serves this checkout on port 4778; `bun run serve` previews its own production build.
- `bun run build:shared` builds both branches into `dist-shared/` with common dependencies and named HTML entries.
- The desktop extension packages its HTML under `sigma-agents/` and merges `assets/` with the desktop renderer's assets. Tabs load `sigma-agents/plm-meeting.html` and `sigma-agents/7777.html`.
- `ELECTRON_PLM_MEETING_RENDERER_URL` selects the meeting development server independently of `ELECTRON_7777_RENDERER_URL`.
- The `plm-meeting` entry in `<repo-root>/resources/thape-config/sigmaagents.jsonc` supplies the agent
  identity, welcome content, and independent session/draft storage keys. Its server profile is `agents/plm-meeting.md`
  in that configuration directory.

Keep meeting interface changes in this branch. The remaining sections describe the compact interface and its
standalone defaults; desktop initialization supplies the meeting agent identity.

## Set up both agents on a new developer machine

Install Git and the Bun version specified by the OpenCode root `package.json`. Start with the OpenCode distribution
checked out at `<repo-root>`, including its `.gitmodules`. The agent repository's configured remote must contain both
`main` and `plm-meeting`; publish the renderer changes on both branches before setting up another machine.
The distribution must also include the updated desktop-tab extension, both entries in
`resources/thape-config/sigmaagents.jsonc`, and the `agents/plm-meeting.md` server profile.
Uncommitted changes on an existing machine are not transferred by these commands.

Initialize the distribution's existing submodules. Their repository URLs come from `.gitmodules`:

```bash
cd "<repo-root>"
git submodule update --init --recursive -- packages/7777 packages/desktop-tab packages/desktop-electron packages/desktop-bridge packages/thape-web resources/thape-config
```

Use `packages/7777` as the primary worktree on `main`, then add a linked worktree for the published `plm-meeting`
branch. Run this once on the new machine, with `packages/plm-meeting` absent:

```bash
cd "<repo-root>/packages/7777"
git fetch origin
git switch main
git merge --ff-only origin/main
git worktree add --track -b plm-meeting ../plm-meeting origin/plm-meeting
git worktree list
```

The resulting layout is:

```text
<repo-root>/packages/
  7777/          # main; owns the 7777 renderer source and build
  plm-meeting/   # plm-meeting; owns the meeting renderer, including recording controls
  desktop-tab/  # desktop extension that loads both agents
  desktop-electron/  # original desktop host and its separate renderer
```

Both agent worktrees share Git objects and remotes, while their branches and working files remain independent.
If the local `plm-meeting` branch already exists, use `git worktree add ../plm-meeting plm-meeting` instead of creating
it with `-b`. If `origin/plm-meeting` is missing, publish that branch from the existing machine first; creating it
from `main` alone will not include its meeting UI or its distinct `@opencode/plm-meeting` package name.
Submodule updates can detach `7777` at the distribution's recorded commit; switch back to `main` when resuming
renderer development.

Install workspace dependencies after both worktrees exist, then build both renderers and the desktop shell:

```bash
cd "<repo-root>"
bun install
cd packages/desktop-tab
bun run build
```

That build compiles both branch entry points together into `plm-meeting/dist-shared/`, then builds the desktop shell.
The extension packages its HTML entries under `sigma-agents/` and merges its `assets/` directory with the desktop's.
The tabs load `sigma-agents/7777.html` and `sigma-agents/plm-meeting.html`, sharing dependency chunks while retaining
each branch's UI. Identical fonts, images, and WASM assets share one packaged copy with the desktop renderer.
Agent identity and session/draft keys still come from `sigmaagents.jsonc`. Run `bun run build:shared` in
`packages/plm-meeting` to rebuild only this common distribution; deploy the entire directory so both HTML pages
can load their shared chunks. The original desktop renderer remains a separate build.

With `OPENCODE_DESKTOP_EXTENSION` exported to the desktop-tab checkout, `bun run build` from `packages/desktop-electron`
also rebuilds this shared distribution automatically. No separate renderer build is needed before packaging.
Follow [Adding another Sigma agent](../desktop-tab/README.md#adding-another-sigma-agent) when extending the shared
renderer list or reusing an existing UI for another configured agent.

Each checkout's `bun run build` still produces its standalone `dist/index.html`. These standalone outputs are
not packaged by the desktop extension. Do not copy `dist`, `dist-shared`, or `node_modules` from another machine.
The meeting standalone build safely removes the old `dist -> ../7777/dist` link before building its own output.

To run the desktop shell with both configured agents, use the extension's development command:

```bash
cd "<repo-root>/packages/desktop-tab"
bun dev
```

For renderer hot reload, run `bun dev` from `packages/7777` (port 4777) and `packages/plm-meeting` (port 4778)
in separate terminals, then start desktop-tab with:

```bash
ELECTRON_7777_RENDERER_URL=http://localhost:4777/ ELECTRON_PLM_MEETING_RENDERER_URL=http://localhost:4778/ bun dev
```

Each tab uses its own development server; an unset variable loads that tab's bundled HTML. For a desktop build,
run `bun run build` from `packages/desktop-tab`; it builds and packages both renderers. Keep meeting UI changes,
including the recorder, in `packages/plm-meeting`, and 7777 UI changes in `packages/7777`. Agent-specific identity,
welcome content, storage keys, and prompts remain in the distribution configuration.

## Develop

For browser development, set `OPENCODE_SERVER_PASSWORD` in the shell that starts Vite. The proxy reads it
at startup and authenticates API requests. Keep credentials out of `VITE_*` variables and version control.

- For a foreground CLI `serve` process, set the same password in both shells. The CLI gives
  `OPENCODE_PASSWORD` precedence when both variables are set.
- To use the signed-in desktop's history, use the `port` and `password` from
  `<desktop-profile>/managed/config/opencode/service-<channel>.json`. Desktop initially writes the port.
  A backend with managed pairing support saves the API password on its first verified start.
  Older builds that leave only a port require an update. The registration under `managed/state/opencode/`
  contains no password.

```bash
# With OPENCODE_SERVER_PASSWORD already set, match the development server's host and port.
export VITE_OPENCODE_SERVER_HOST=127.0.0.1
export VITE_OPENCODE_SERVER_PORT=4096
export VITE_OPENCODE_7777_ACTIVATE_IN_ELECTRON_ONLY=false
bun run dev --host 127.0.0.1
```

Inside Desktop, 7777 uses the host's private relay. Use Desktop's Pairing screen or `pair --remote` to
opt in to remote access. An ordinary backend restart preserves the mobile pairing and enabled tunnel route.
Changing the password or signing in under a new enrollment invalidates old pairings. Disabling remote access
forgets the tunnel address.

Run the checks from this repository:

```bash
bun test
bun run typecheck
bun run build
```

`bunfig.toml` loads `src/test/preload.ts` only for tests. It compiles imported JSX with Solid's hyperscript runtime
for the headless logic suites, preserving Solid's default and `--conditions=browser` module resolution. No
`BUN_OPTIONS` override is needed. Development and production rendering still use Vite's Solid compiler.

### Browser verification

Keep the existing app and dev server running during verification. With Codex browser automation, select the
existing meeting tab through the documented API:

```javascript
await cua.getState()
const tab = await cua.getTab({ url: "http://localhost:4778/" }, { browser: "iab" })
await tab.getScreenshot()
```

Renderer smoke verification requires the selected tab's accessibility state and a screenshot showing the meeting
UI. Browser inventory only confirms that the tab exists. Exercise recording, transcription, and other interactions
separately when verifying those behaviors.

## Direct Integration (Without an iframe)

The app can mount directly inside another SolidJS web application. Add this package's source to the target
application's workspace, use the same `solid-js` version for both applications, and make `solid-js/web` available to
the target application's bundler. The target Vite configuration must also support this package's `@` alias,
Tailwind plugin, and workspace dependencies; `vite.config.ts` is the reference configuration.

Add the dedicated mount element where the agent should appear. Its parent must provide a usable height:

```html
<div id="oc-agent" style="height: 100%"></div>
```

Then import the package entry once from the target application's client entry:

```ts
import "<repo-root>/packages/7777/src/entry"
```

`src/entry.tsx` finds `#oc-agent`, loads the package styles through `src/app.tsx`, and mounts the SolidJS application.
Load the entry after the mount element exists; it intentionally does nothing when `#oc-agent` is absent. The target
application must also serve this package's `public/` assets at its public root.
The package-owned rules in `src/index.css` are scoped below `#oc-agent`; the shared Tailwind and OpenCode UI styles
remain global. Configure the target application's `/api` route or development proxy to reach the OpenCode server,
matching the proxy setup in `vite.config.ts`.

The `activateInElectronOnly` build option defaults to `true`, so the entry mounts agent7777 only in Electron. This
prevents a copied `dist/` bundle from issuing OpenCode API requests when it is loaded by a normal browser. To build
agent7777 for direct standalone browser use, disable the option at compile time:

```bash
VITE_OPENCODE_7777_ACTIVATE_IN_ELECTRON_ONLY=false bun run build
```

Electron-flavoured WeCom/WeChat user agents are treated as normal browsers, so they also require the standalone build
option.

When hosted in a desktop external tab, the app reads the tab's `localAgent` value from desktop initialization and uses
it as the OpenCode agent ID for session creation, agent switching, and optimistic messages. If the desktop tab does
not provide a value, the standalone app defaults to `7777`.

Desktop tabs can share one copy of this renderer bundle and configure their current-session and draft persistence
through `storageKeys` in their `sigmaagents.jsonc` entry:

```json
"storageKeys": {
  "sessionID": "opencode.7777.session.id",
  "sessionDirectory": "opencode.7777.session.directory",
  "promptDraft": "opencode.7777.prompt.draft"
}
```

These values preserve the existing 7777 session and draft. Give another agent three different keys to keep its saved
session and draft independent while reusing the same `7777/index.html`. Desktop initialization supplies the keys
before session restoration or composer persistence. Old hosts that omit `storageKeys` and standalone deployments
use `src/new-session/agent-default-config.json`, whose defaults retain the existing keys. Changing a key selects a
different entry without migrating or deleting existing data. Model/UI preferences and accepted-prompt history are
unchanged by this configuration.

## Open Source Notes

This package should not depend on a contributor's local home directory or private company resources. Use
`<repo-root>` in documentation when referring to the monorepo checkout, and keep private agent prompts, internal
network paths, credentials, and localStorage dumps out of commits.

The production/private 7777 agent prompt is not included verbatim. A sanitized reference template lives at
`docs/reference/7777-agent.md`; copy and adapt it for a local OpenCode agent configuration if needed.

## Code Layout Parity Review

The managed Meeting entry requires the host’s PLM Meeting identity, directory,
welcome and storage keys. The project selector and file pane use the admitted Meeting
workspace. Recording continues in the managed service when the tab is hidden. Stopping
saves the MP3 in that workspace before requesting transcription. Inline text and image
attachments keep their draft receipts.

The managed Rune build uses `bun run build:rune` and emits `dist-rune/`. Only
`src/rune.ts` attaches the private embed channel. It loads the authorized profile before
importing the shared entry so each document gets independent stores, drafts and SDK clients.
`src/runtime/rune/` translates the generated client’s requests to named host operations.
The managed entry reports readiness after Solid mounts in the application root. The host keeps
the startup deadline active while the entry loads. Single-frame Stop can pass a waiting upload
without interrupting its byte acknowledgements. Before navigation the document waits for pending
submissions to settle, then saves the latest draft including any restored attachment. A failed
save allows retry or explicit discard. Within each host-bound profile, the selected
conversation keeps the original draft key. Switching parks its contents by session ID or in
a separate fresh draft slot. Confirmed deletion clears drafts for the removed sessions only.
The logical SDK origin never needs network access. Unsupported operations fail locally.
Rune slash suggestions use local actions and the service's agent-filtered skill names.
Selecting inserts a trigger or mention. Only explicit submission can invoke the action.
The managed document never requests a general command list or skill bodies. Reopen the
menu to retry a failed read. The model picker is available through `/model` when enabled.
Each Rune file gesture owns one Chromium input and the original draft. A new gesture
retires a missing panel return. Escape, a stale change and a disposed editor cannot
attach a file to another draft. The native choice itself has no preparation deadline.
The Job menu in `src/session/header/rune-jobs.tsx` uses the host-verified child list.
Electron continues to load `src/entry.tsx` and use its own preload and storage.

Enabled model managers open **Connect provider** from `providers/models/manage.tsx`.
The compact `providers/connect/` dialog, form and attempt machines follow the main app's module boundaries.
The dialog owns its search, account confirmations and browser authorization steps. The composer captures the
active session or draft in `providers/catalog/loader-compact.ts` for catalog refresh and explicit model selection.
Account actions in `settings/providers/` use the server's credential IDs. Closing the dialog retires its attempt.
`providers/provider-icon.tsx` supplies the model picker, manager and connection dialog with the same provider artwork.
It uses the public UI icon registry and retains the compact OpenCode mark and custom-provider asset.
Provider sign-in and MCP elicitation evaluate the same wire conditions through the compact
`runtime/server/form-conditions.ts` helper. Each form supplies its own preceding answers and owns validation.

`session/session-domain.ts` selects delivered prompts in the compact nine-dialog window for Jump to message,
keyboard navigation, Fork, the review range and manual compaction eligibility. Queue Undo and editing share
the reconstruction check in `composer/prompt.ts` for cards saved with a queued prompt.

In PLM meeting, `session/screen.tsx` selects the Conversation tab when the header opens Find. Selecting a file
preview closes Find and clears its highlights.

`composer/client-slash-command.ts` resolves local and server commands for both suggestions and typed input.
`session/composer/controller.ts` supplies the session actions to the editor. The header and
`session/commands/session-commands.ts` share one New session controller and one Undo/Redo controller.
`composer/commands.tsx` opens the mounted model picker after the editor regains focus.
The compact command set works without a host command provider.
`session/commands/compact.ts` asks the public client to compact the active session using its server model.
The client owns the inbox entry and receipt. The local command tracks one attempt per activation, checks the
inbox and messages after an uncertain response and never resends automatically.

The full app offers session import through its project menu. 7777 owns the same action in
`home/sessions/import-session.ts` because the active directory's session picker is its entry point.
The public client's `experimental.session.import` handles the transfer and older export formats.

The header and recent-session rows share **Regenerate title**. The local `session/commands/regenerate-title-machine.ts`
tracks pending attempts by server and session. Its `regenerate-title.ts` driver gives generation 60 seconds and
confirmation 15 seconds. Switching sessions in the same directory lets the attempt finish for its original target.
A rename received during confirmation takes precedence, and starting deletion retires the attempt.

The compact app opens subagent tasks and session references in a read-only dialog so the parent composer stays mounted.
`shell/routes/session-transcript.tsx` connects both navigation actions to the shared dialog stack. Task cards require a
direct child. A reference can also open from a new draft and must resolve to an unarchived session in the same
directory. Each open transcript owns its history and listens to the existing event stream.
`shell/routes/session-reference-lookup.ts` resolves titles beyond the latest Recent sessions page. Its
`session-reference-lookup-machine.ts` lets a rename take precedence over a pending response and keeps removed
references unavailable. The compact `shell/routes/session-transcript-model.ts` owns target validation, transcript
reads, reconnect and disposal. Copy and Quote in follow-up preserve the original reference token.

In `shell/routes/session-ui-provider.tsx`, the composer and main timeline share the public Markdown provider’s
`sessionTitle`, `openSession` and `sessionMenu` callbacks. Each nested viewer has its own lookup and menu.
The local `session/session-reference-menu.tsx` uses the public Menu, restores focus on dismissal and closes when
the target disappears. It shares `session/copy.ts` and the public `@opencode/session-ui/copy` helper with the
existing session copy menu. `session/timeline/message-timeline.tsx` connects each transcript's session data,
shell callbacks and preferences to the shared providers and renderer. The main timeline also supplies its
composer actions and changed-files source.

The transcript viewer, message picker, fork confirmation, Rename, Delete, Context usage, Review turn changes
and Manage models use `shell/commands/scoped-dialog.ts`. Each opening has its own ID and follows its owner's abort signal.
The public dialog stack guards deferred opens and restores focus. The compact adapter closes the matching
layer when its owner retires. Fork can settle a cancelled confirmation immediately. Confirmed session writes
keep the lifetime of the command that started them.

When `manageModels` is enabled, the manager lazy-loads Connect provider as a child on the same stack.
Escape and Done return focus to Connect provider in the manager and preserve its search. Selecting a
connected model closes both layers and focuses the composer. Browser fixtures exercise delayed manager
loads during navigation and while a replacement dialog has focus. [Verification results](docs/code_parity.md#validation)

Undo, Redo, Review and New session use the public `@opencode/ui/icon-button` control. The adapter in
`session/header/session-header-actions.tsx` gives these four buttons their compact shape and sizing.
Each action owns its label, tooltip, availability and click handler.

`runtime/server/errors.ts` decodes config and model error details before formatting them. If the details
are malformed, the banner uses the server's message, including legacy `data.message`, then the enclosing
error or localized fallback. Session recovery uses the public client's missing-session guard and matches
the requested ID. Older servers can identify that session through the legacy not-found message.

New conversations follow the main app's draft-before-submit behavior. `new-session/controller-compact.ts`
opens a local draft, and the compact-only `new-session/draft.ts` supplies location catalogs without a session ID.
`composer/submit.ts` creates and activates the server session on the first nonempty submission, then sends the captured
message, attachments and model selection. Startup without a saved session and deleted-session recovery also open drafts.
When a saved-session lookup fails, **Retry** looks up the same session again. Its ID, directory and unsent
draft stay in tab storage until the session loads or the server confirms that this particular session was deleted.
On confirmed deletion, the local draft opens with the saved prompt and attachments.
The embedded app keeps this orchestration in its existing compact controller and bootstrap modules instead of the main
app's routed `new-session/composer-adapter.ts`; recent sessions remain available while drafting.

`scripts/build-shared.ts` owns the compact agents' shared distribution build. It is maintained on `main`
and inherited by `plm-meeting`; either sibling checkout can run `bun run build:shared` to write its own
`dist-shared/`. It preserves branch-local imports and standalone outputs while sharing dependencies.
The desktop extension packages its HTML under `sigma-agents/` and merges `assets/` with the desktop renderer's assets. Tabs load `sigma-agents/plm-meeting.html` and `sigma-agents/7777.html`.

Each renderer builds its own stylesheet with the public UI theme. The compact Tailwind exclusions in
`src/tailwind-sources.css` keep app, desktop and lab markup out of utility generation. The shared build applies
the same exclusions to the sibling entry, including when that checkout uses an older stylesheet.

The review-source assessment uses parent `3064ac5302`, including the GUI extension split. Matching local filenames are
not shared imports: see the parity table for actual public exports and the remaining compact responsibilities.
7777 is an independent Git repository. Refactors use this checkout's behavior and public shared-package exports;
they do not rely on `packages/thape-web/app` source.
File URL encoding uses `@opencode/util/path`; URL composition and directory search remain local.
Recent sessions, session actions, and directory-scoped refreshes use the same package's `sameDirectory` helper.
For example, a session saved under `C:\Work\Agent` appears when the active directory is `c:/work/agent/`.
Requests and stored settings keep their original path spelling.
The embedding host's payload schemas and MessagePort client come from `@opencode/desktop-bridge/desktop-renderer`.
The platform bridge listens for the port before importing the client. File picker and clipboard replies produce native
`ArrayBuffer` values from structured-clone bytes or legacy base64.

`shell/routes/session-ui-provider.tsx` follows the main app's session UI provider boundary and supplies the shared
Markdown renderer's local-file callback. In the desktop host, file links open through `FilesOpenPath` in the system's
default application (for example, Excel for `.xlsx`); relative paths resolve against the current session directory.
For generated links such as `sandbox:/C:/workspace/report.xlsx`, the provider passes the absolute Windows path to the host.
The compact provider reports native opening errors through a toast and leaves browser-only file links inert.
Timeline Markdown displays workspace images in both the browser and desktop host. Relative paths resolve from
the active session directory. Absolute paths under that directory work too. The local `runtime/server/image.ts`
adapter uses the session client's file reader and keeps automatic reads scoped to that workspace. The shared
Markdown renderer owns image loading, retries and URL cleanup when the message or session changes.

Choose **Timeline → Wrap code blocks** in the gear menu to wrap long lines by default. Horizontal scrolling is
the initial setting. The browser remembers the preference. A single overflowing block can still switch between
wrapping and scrolling with its own toolbar button.

PLM renders DOCX, PPTX, and XLSX through `@opencode/gui-plugins/microsoft-office/preview`.
The file panel supplies PLM translations, clipboard access and external-link handling, and checks the 25 MiB
limit and archive signature before loading a viewer. Each format loads its worker, engine and fonts on demand.

Session labels share `@opencode/util/session-title-fallback`, with a local wrapper preserving the recent-session
agent fallback for absent titles.

Select text in an assistant answer and choose **Quote in follow-up** to add the excerpt to the current draft.
Tab focuses the action and Enter adds the quote. Scrolling the excerpt out of view hides the action. It returns
when the selection comes back into view. Escape dismisses it until you change or clear the selection.

Choose **Edit quote comment** beside a quote to add a note. **Save** updates only that card. Save an empty
comment to clear the note and keep the excerpt. **Cancel** or Escape discards the edit. Clicking outside
keeps an unsaved change open. Saving leaves the quote in your draft until you send it.

In **Review turn changes**, choose **Latest turn**, **Working tree**, **Branch changes**, or **Committed changes**.
Click a line number or select a range, enter a comment, and choose **Comment**. The dialog returns to the composer
with a card beside your existing draft. The card records the file, line range, diff side, and up to two preview
lines from the displayed patch, including deleted lines. To use a different base in a branch or committed
comparison, enter the reference and choose **Compare** before selecting lines.

Choose **Edit file comment** beside a draft card to revise its text. **Save** keeps the original file,
line range, diff sides and preview. File comments require text. Use the remove button to discard the card.
File and quote edits share `composer/card-comment-machine.ts` and `composer/editor/card-comment.tsx`.
Switching drafts or removing the card discards an unfinished edit.

You can send cards on their own or with text, mentions and attachments. A server slash command consumes its arguments
and attachments and keeps the cards for the next message. Under `session/timeline/`, `quote-text.ts` captures
eligible answer ranges, `quote-machine.ts` tracks selection and dismissal, and `quote.tsx` handles browser
events and focus. The local `composer/quote-position.ts` places the button in the visible transcript.
The compact review adapter in `review/comment.ts` translates shared line selections into draft cards. Both use the
existing composer context and the public session UI card and presentation contracts.

The timeline shows quoted text, plugin notes, and older browser-element comments attached to user messages.
Server-file references appear beside inline attachments. Hover over a reference to see its path. Displaying the
card uses the saved filename and MIME type without fetching the file. The shared `@opencode/session-ui/presentation` reader
maps message metadata to the timeline’s `SessionUserPresentation` type.
It also handles existing file comments, including the plain-text format used in older sessions.

Click a non-image attachment in the transcript, or focus its card and press Enter or Space, to download it.
The filename uses the basename from the message. Image cards open their preview. The local
`session/composer/timeline-actions.ts` implements the public `SessionUserActions.openAttachment` callback.
It reads the delivered bytes or the just-sent prompt’s local attachment URL. Session export and attachment
downloads share the compact browser download helper in `runtime/platform/download.ts`.

`providers/catalog/providers.ts` indexes the public client’s provider and model lists by catalog ID. It builds
picker options directly from that index with separate catalog and API IDs, costs, capabilities and variants.
Each publication gives the mutable picker store its own option data. The tooltip keeps its modality order
and omits unknown reasoning support. Connection eligibility uses the live catalog’s provider activation and
model enabled fields.

Timeline scrolling follows the main app's `session/timeline/{interaction,machine}.ts` layout. The compact screen
uses the public `ScrollView` for its focusable viewport, keyboard navigation, nested scrolling and draggable
scrollbar. The local interaction adapter measures the viewport and handles upward keys and text selection.
The public `createAutoScroll` hook handles the wheel and owns the pause state, resize pinning and overflow anchoring.

The local machine distinguishes layout shifts after activation or **Jump to latest** from reader input. After an
upward key or text selection, a delayed scroll event near the end preserves the pause. Moving back to the end
or shrinking the scroll range can resume following. While paused, **Jump to latest** appears when the reader
is at least ten pixels from the end, including when the content grows without a scroll event.

Click the header's **current/9** counter to **Jump to message**. Search the displayed prompt, attachment names,
quotes, file comments and note cards. Each matching prompt appears once with an excerpt from the matching field.
Choose a result to scroll to it. Search uses the loaded transcript and makes no file or history requests.
Escape returns to the counter. **Jump to latest** resumes following.

Choose the magnifying glass in the header to **Find in conversation**, or press **Ctrl+F** (**Command+F**
on macOS) with focus in the header or transcript. Find highlights each occurrence in the displayed prompts
and replies, including phrases that span inline Markdown. **Enter** or **Down** moves to the next match.
**Shift+Enter** or **Up** moves back. The search wraps at either end. **Escape** closes Find and returns
focus to the control that opened it.

Each session reference or subagent transcript has its own Find bar. The compact renderer mounts the entire
nine-dialog window, so `session/timeline/search-ranges.ts` matches the rendered text directly. It skips tool
output, controls and hidden prompt context. Find makes no history requests. New text updates the count while
you read, and switching sessions clears the search.

With focus in the header or transcript, press **Ctrl+Alt+G** to open **Jump to message**. Use **Ctrl+Alt+[**
and **Ctrl+Alt+]** to step through delivered prompts. On macOS use **Command+Option** with the same keys.
From the live end, stepping back selects the newest prompt. Stepping forward past it resumes following.
Scrolling manually moves the starting point to the prompt near the top of the transcript. The shortcuts leave
the composer, request forms, nested scroll areas, dialogs and the embedding page in control of their keys.
`session/timeline/cursor.ts` locates the selected prompt and returns focus to the transcript after a jump.
`interaction.ts` handles scrolling for both Jump and Find and clears the selection when the viewport moves.

By default, the header's **Thinking** button switches between hidden and expanded thoughts. Individual thought
sections can still be folded. To customize the timeline, open the header gear and choose **Timeline detail**.
Select **Everything**, **Detailed**, **Compact**, **Quiet** or **Text only** to apply a preset immediately.
Even Text only keeps required error notices visible.

After selecting a preset, open **Advanced** to show, hide or group shell activity, file edits, thinking,
subagents, notices, other tools and commentary. Shell, file edits and thinking can also start collapsed.
The dialog shows **Custom** when the combination no longer matches a preset. The header's Thinking button
and the two tool expansion controls now update this configuration. **Restore original settings** returns to
the preferences you used before selecting a preset. Changed files and code wrapping remain independent.

`settings/timeline-detail.tsx` uses the public presets and categories from `@opencode/session-ui/timeline/detail`.
The browser saves this optional configuration under `opencode.7777.timelineDetail`. The main timeline and
read-only transcripts share `session/timeline/message-timeline.tsx`, which switches the shared renderer
between its original and configurable modes. Changing presets within configurable mode keeps the renderer mounted.

Completed turns show their changed files by default. Turn them off under **Timeline → Changed files** in the
header gear menu. This browser remembers your choice. Expand a filename for its patch. If the read fails,
the row keeps its recorded paths and offers **Retry**. The header’s **Review turn changes** dialog is also available.

The same Timeline menu offers **Expand shell tool parts** and **Expand edit tool parts**. Both start off
in the original mode.
Each preference takes effect on the current timeline and is saved in this browser. The compact adapter passes
them to the public `SessionTimeline` through `shellToolDefaultOpen` and `editToolDefaultOpen`. Shared rows
handle tool grouping and manual disclosure. For a completed edit with file metadata, the first file’s patch opens
by default. An edit with only input text still offers its patch for manual expansion.

Expand a running shell to see its output as it arrives. Background commands keep updating while their
shell is running. Completed commands with saved output open directly from the transcript.
The public `@opencode/session-ui` shell row owns cursor reads, polling and the final output.
`runtime/server/global-sync/session-shells-compact.ts` connects it to the active directory. The first
live-output read loads the running-shell inventory. Reconnect refreshes that inventory, and switching
sessions or directories cancels pending reads.

The main timeline and read-only transcripts project model names from the same directory catalog as the picker.
Historical labels also resolve for disabled providers. The public `@opencode/session-ui` rows format message
labels and switch notices, falling back to the recorded model ID while its catalog entry is unavailable.

The optional rows use the public `SessionTimeline` and `TurnDiffSource` from `@opencode/session-ui`.
The compact source owns the cache for the active runtime while the preference is enabled.
The local `session/timeline/turn-diff-machine.ts` decides when a changed-files row can load or retry.
`session/timeline/turn-diffs.ts` owns the requests and their cancellation. The compact cache lives
with the visible nine-dialog window. Prompts steered into the same turn share the diff identified by its closing
idle marker. The public client reads three context lines for the requested turn, with a 15-second deadline.
Rewinding past that marker, moving it outside the window, switching sessions or disabling the preference
releases its patch and cancels pending work. The settings provider uses `settings/context.ts` to keep its
context identity across development updates to `settings/model.tsx`.

The compact timeline uses `createDisplayTimelineMessages` from `@opencode/session-ui/timeline/projection`
to adapt assistant text for `SessionTimeline`. In the display
text it wraps bare HTTP(S) URLs inside full-width Chinese parentheses as Markdown autolinks, keeping trailing
prose and inline code outside the target. The context inspector and export read the original transcript.
Solid tracks each visible message and content part by object identity. A text delta updates the existing part,
so earlier messages and their charts keep their views. A replacement message gets a fresh view even if it has
the same ID. If a snapshot changes a part from text to reasoning in place, the timeline uses the raw reasoning text.

`shell/routes/session-ui-provider.tsx` opts into `@opencode/session-ui/markdown-echarts` and supplies its translated
labels. Shared Markdown detects completed fences and disposes each chart when its block changes or leaves the
timeline. The shared adapter loads ECharts for recognized charts in timeline text parts, including compaction
summaries. Reasoning keeps its fenced code. Charts resize with their containers.
**Show source / Hide source** reveals the original highlighted JSON, and **Copy** copies that source.
The source stays readable while a chart loads or if rendering fails.
**Reset** recreates only that chart from its original options, clearing zoom, pan, dragged-node positions, and legend
selections while preserving source visibility and the chosen size/proportion. The adjacent **Small / Medium / Large**
and **Wide / Square** selectors change one chart's viewport without resetting interactions. Choices are temporary.

The shared chart adapter selects initial layouts from series types, coordinates, and density.
The defaults were checked against the 24 chart examples in the compact timeline:

| Size   | Square                                                          | Wide                                                                              |
| ------ | --------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Small  | Gauge, completion doughnut, simple pies with up to three slices | Available as a manual choice                                                      |
| Medium | Labeled pie, rose, radar, funnel, polar bars                    | Line, stacked/grouped bars, scatter, bubble, boxplot, step/area, pictorial bars   |
| Large  | Force graph, sunburst                                           | Heatmap, Sankey, candlestick, tree, theme river, parallel coordinates, Gantt bars |

Small/medium/large widths are capped at 420/560/680px for square views and 640/840/1000px for wide views. All shrink to
the available pane width. Wide views use 16:9 with a 280px minimum height on narrow panes; square views remain 1:1.
Dense series, multiple grids, and multiple pie/gauge plots receive more space. Mixed chart types use the largest
required size. Radial trees and chord diagrams use square views; treemaps use large wide views.

Display-only adjustments reserve room for outside sunburst labels and separate a bottom legend from a bottom zoom
slider. A theme-river-only option missing `singleAxis` gets a time axis in place of unused Cartesian axes. Explicit
single-axis configurations remain intact. These defaults improve common layouts; arbitrary authored labels and
positions can still require manual sizing. Source JSON is preserved exactly.

Use a fenced `echarts` block containing a direct, strict JSON option object, for example:

````markdown
```echarts
{"title":{"text":"Example"},"series":[{"type":"pie","data":[{"name":"A","value":2},{"name":"B","value":3}]}]}
```
````

Fenced `json` blocks are also recognized when they contain a nonempty `series` object/array with supported built-in
types and `data`, `nodes`, or a `dataset`. Other JSON remains code. A chart appears when its fence closes or the
message finishes; incomplete JSON stays visible during streaming. Charts use a white surface with ECharts' light
defaults while honoring supplied colors and background options.

The shared chart parser passes JSON data to ECharts. In explicit `echarts` fences, a
`color` value written as `function() { return undefined; }` is read as `null`, so ECharts can use its default color.
JavaScript callbacks are never executed. Custom/plugin chart types, maps, and option wrappers (`option`, `baseOption`,
`options`, `media`) are unsupported. Tooltip rendering uses rich text. HTML data views, navigation links, image
resources, prototype keys, and regex dataset filters are excluded.
Only built-in `filter` and `sort` dataset transforms are supported. These presentation rules do not change stored
messages or copied source. Fixtures and browser coverage remain local in `component-tests/echarts*`.

Context usage follows the GUI plugin's `context/{indicator,tab}.tsx` boundaries. The header renders the public
`ContextUsage` indicator from `@opencode/gui-plugins/context/context-usage` inside its native button. The local
adapter owns pointer and keyboard activation, focus restoration, and the cost, context, and token tooltip.
The header and inspector read one reactive usage model and formatted USD cost from the session commands.
Local `context/model.ts` matches the step to the compact catalog. It uses `lastAssistantWithUsage` from
`@opencode/client/solid` to respect undo boundaries and completed compaction, and `TokenUsage.total` from
`@opencode/schema/token-usage` to sum the latest step and the server's cumulative token counts.
Missing usage or model capacity stays unknown in the details;
reported zero tokens remain zero. No app or plugin-host internals are imported.

Click the header's context ring, use **/context**, or choose **Add → Commands → /context** to open the read-only usage
dialog for the current session. `context/dialog-compact.tsx` owns the shared lazy dialog entry point for the ring and
command; this compact-only boundary replaces plugin-host mounting. The dialog is 900 px wide where space allows,
with 8 px side margins on narrow screens, and dismissal restores focus to the opening control.
It shows the session creation time and the start time of the latest assistant step with usage as **Last Activity**.
Both use the selected language and local time zone. Last Activity shows a dash until a usage step is available.
The dialog shows that step's model, provider, context capacity and token breakdown alongside server-reported
session totals and cost. Totals are not reconstructed from the bounded message window, and no extra transcript read
or server command is needed. The dialog updates from the current runtime and closes when its activation changes.
Choosing the command from the Add menu preserves an existing draft and mentions; inline execution preserves
attachments. Like `/export`, it rejects arguments without sending or clearing the draft. The header's existing
ring and tooltip remain available.

The dialog counts all loaded messages and shows user and assistant counts separately. The total includes other
records such as system messages and compactions. It can exceed the timeline's nine dialogs. Expand **Raw messages**
to see each record's type, ID and local creation time. The header stays visible while you scroll through its JSON.
The latest loaded system message has its own collapsible section and includes loaded instruction updates.

`context/tab.tsx` keeps inspection in the lazy dialog and uses `context/format.ts` for localized numbers and dates.
The public `Markdown`, `File`, `Accordion` and `StickyAccordionHeader` components render the records. Only expanded
records call `@opencode/session-ui/raw-message-file` for the JSON, filename and cache key and mount file viewers.
Inspection updates from the existing runtime without extra API reads.
Choose **Export session** beside the loaded-history description, or use `/export`, for the complete saved transcript.
Closing or changing activation discards the inspector's view state.
Summary and docked plugin panels remain outside this compact view.

The header's **Review turn changes** control reuses `@opencode/session-ui/session-review` in a lazy dialog.
It defaults to snapshot changes from the latest turn, with shared file accordions, counts, and split/unified diffs.
Choose **Session history** to compare the turns containing two delivered prompts in the visible nine-dialog window.
The range includes both turns. Picking the same prompt at both ends reviews just its turn. The compact controls in
`review/history-range.tsx` reuse the message picker's prompt labels and the public `Select` component.
If either prompt leaves the visible history, the dialog returns to **Latest turn**.
A shared selector adds working-tree, branch, and committed comparisons through the public `vcs.diff` API, scoped to
the active session's directory. Branch and committed comparisons share the base-reference form, applied on Compare
or Enter. Both start at the common ancestor with that base; branch review includes uncommitted changes, while committed
review ends at `HEAD` and excludes them. `review/parts.tsx` owns the title, description, and empty states, keeping mode
presentation out of the rendering/lifecycle panel. `review/{machine,model,panel,parts}` follows
the review plugin's boundaries in `packages/thape-web/gui-plugins`; the compact-only `review/trigger-compact.tsx` supplies its
header action. `shell/commands/session-dialog-compact.tsx` gives Review and Context their fixed-size shell,
loading state and error boundary. Each opening captures its runtime and focus destination. Escape returns
focus to the header trigger, closing a command-opened Context restores the composer caret, and adding a review
comment focuses the draft that received it.
The local `review/machine.ts` routes the existing event stream for the open dialog. Reconnects and the captured
session's execution outcomes and reverts refresh the selected comparison immediately. Only VCS modes refresh on
file events from the same directory. The driver in `review/model.ts` waits 100 ms after the last matching file event
and cancels that timer when another read starts or the dialog closes. Changing the comparison, closing the dialog,
or switching sessions aborts the active read. The dialog and inline turn diffs share the bounded read in
`runtime/server/operation.ts`. It enforces a 30-second deadline for the dialog and 15 seconds for inline diffs,
including response decoding. A dialog timeout retries the same comparison, including its base or selected prompts. The review machine
discards late replies, and transport failures keep their original error. Drafts are preserved. Staged-only review
(unsupported by the current public API), arbitrary Git revision ranges, and docked extension panels remain outside this
compact view.

`runtime/server/runtime.ts` and `runtime/server/data.ts` follow the main app's separate orchestration and data-adapter
boundaries. The runtime owns the activation's disposable Solid root, cancellation, publication and refresh scheduling.
The compact `runtime/server/global-sync/session-history.ts` driver reads the inbox and first history page in parallel.
It shares `session/timeline/controller-projection.ts` with the timeline and checks the current revert boundary
after each page. Hydration starts at 36 records and pages until nine visible user or shell dialogs or the end of the cursor.
The cache excludes queued prompts and retains staged messages for Redo. A server revert that leaves the window
short can schedule another refresh through the same runtime. If a server commit overtakes a read, the cache
discards the stale page and the runtime starts again at the latest messages. The data adapter creates one
`createData` instance from `@opencode/client/solid` inside that root and guards session snapshots.
Shared data owns durable session records, messages, pending inbox snapshots and location catalogs.

The main session and read-only transcripts use the runtime’s `refreshStatus` to read their own entry from
`session.active()`. A successful read sets a missing entry to idle. A failed activation read falls back to idle,
while a transcript keeps its last status. A newer execution event or optimistic status update takes precedence
over an outstanding read, and disposing the runtime cancels it.

`runtime/server/global-sync/session-cache-pending.ts` reconciles HTTP admissions, promotions and removals with
the shared inbox. An inbox event acknowledges its own ID, accounting for moves and withdrawals confirmed
after that admission. A successful hydration acknowledges receipts recorded
by the time its read began. If a delivery change arrives before the shared inbox has the item, its HTTP receipt
supplies the content and the adapter schedules the usual refresh.

`runtime/server/global-sync/session-cache-messages.ts` owns cursor termination, live-row reconciliation, optimistic
echoes, cancellation markers and skill/selection messages. Both caches stay local to the activation. A queue edit
supplies one set of retained and removed IDs to the transcript, and each published view uses the same pending list
for the queue and its messages. The adapter batches these changes with the shared event reducer.
`session/composer/timeline-actions.ts` supplies the public `SessionUserActions.pending` callbacks for the
active root session. The runtime reads pending status from the shared client. When an HTTP receipt arrives
first, it uses the confirmed delivery mode, the most recent idle marker, and delivered prompts in the current
turn. The timeline and the queue panel use the same local queue controller for moves and cancellations.
`runtime.test.ts` covers atomic publication, overlapping snapshots and mixed shell/user hydration.
`session-store-compact.ts` exposes reactive views and local UI state. Transport, directory request discovery and
embedded behavior stay local.

The compact `session/commands/dialog-jump-to-message.tsx` and `session/commands/fork-dialog.tsx` follow the
main app's command entry points. Both use the local `message-picker.tsx` with the public `SearchList` and `Dialog`
controls. The picker reads presentation metadata for delivered prompts with `readPromptPresentation`. It lists
prompts newest first within the nine-dialog window and closes when its session activation ends.
`@opencode/session-ui/message-picker` prepares searchable excerpts for Jump and
display labels for Fork. Both commands filter those rows in memory and share the label fallback with the
review range. Jump scrolls the transcript to the selected prompt.

`session/{fork-machine,fork}.ts` gives the timeline and the composer’s `/fork` picker one operation per session
activation. `session/commands/fork-dialog.tsx` supplies its labels to the shared local
`draft-confirmation.tsx` dialog. Fork and the session commands use `samePromptDraft` from
`composer/schema.ts` to detect edits while waiting. The write has a 30-second
deadline. The normal session-switch path seeds the new draft before history hydration, so Retry preserves edits.

Transport scheduling follows the main app's `runtime/server/{request-queue-machine,request-queue}.ts` boundary.
One immutable machine owns active slots, FIFO waiting order, request IDs and stall-warning state; the driver owns
fetch, promise callbacks, cancellation and timers. The compact queue retains four total slots, two slow slots and
FIFO among eligible requests, without the main app's request priorities or transport disposal API. Server and directory
clients still share the same fetch/origin budget. Free slots dispatch synchronously; event streams bypass scheduling.
Slots release at response headers or fetch failure, including synchronous throws, while caller cancellation continues
to reach streaming bodies. Header deadlines remain 60 seconds, or ten minutes for worktree creation; stall diagnostics
retain their two-second threshold and ten-second cooldown. Pure transition tests cover immutable snapshots, stale
events and watcher cleanup; transport tests cover dispatch ordering, cancellation races and streaming behavior.
The implementation and tests stay local, with no app-source imports or new shared-package exports.

`session/session-ownership.ts` captures the active request client, runtime, session ID and local agent together with
the activation check used by submit/interrupt, undo/redo, queue actions, and permission/form reads and replies.
It follows the main app's ownership boundary using the compact runtime's identity instead of a routed key watcher.
Mutations and follow-up refreshes use that captured runtime directly, removing global cache and refresh forwarding.
Returning to the same session with the same client still invalidates earlier results; disposal or changing the selected
ID before activation also rejects stale writes. The helper adds no subscriptions or cancellation policy. Existing consumer
tests retain coverage for draft restoration, request routing, pending flags, errors and successful prompt history.

`session/requests/sync-compact.ts` coordinates directory reads and replies for the permission and form docks.
Each list retains its public client payload type when combining a server snapshot with events received during
the read. Only the latest read for that list in the active session and directory can publish or report an error.
The dock computes one breadth-first set of session IDs for pending permissions, forms and newly discovered
permission notifications. The active session comes first, followed by its descendants in sibling order.
Recent-session deletion uses the same traversal for the branch being removed. If a directory read or an event
reports a pending request from an unknown session, `session/requests/request-ancestry.ts` follows its parent IDs
through the public session client. Each activation shares lookups for missing parents. A walk has 30 seconds to
resolve, and **Retry** repeats the outstanding lookups after a failed read. Requests whose owners are already known
stay available throughout. A child can use its own directory for web-search providers.
The permission and form adapters retain their public client endpoints, event filtering and child-session routing.
Replies keep the request visible until accepted, block duplicate submissions, preserve failures for retry,
and ignore results from an earlier activation even after returning to the same session. An older response
cannot clear a newer pending reply. Web-search forms have their own two-step reply protocol.
This compact-only module replaces duplicated lifecycle code without depending on the main app or moving request
policy into the shared `session-ui` rendering library.

Under `src/session/requests/`, `session-permission-dock.tsx` renders optional tool descriptions, resources and
all three permission decisions. `session-question-dock.tsx` passes the form fields to `question-prompt.tsx`.
Both use the public `@opencode/session-ui/dock-prompt` shell and `@opencode/ui` controls. Regular answers and
the closed custom answer share the same option button and numbered `Keybind`. Clicking the custom mark toggles
selection. Clicking the rest of the button opens the text editor.

`question-machine.ts` owns answer edits, progress navigation, and reply construction. Each mounted request has
its own state through `question-state.ts`. A custom answer has its own place in selection order. Editing, clearing,
or disabling it preserves explicitly checked options, even when their values match the typed text. The reply
includes matching values once. The editor retains the original text, including whitespace and newlines.
`question-drafts.ts` keeps the current step and answers for up to 100 recently edited requests in memory.
Returning to a pending question restores its draft by server, directory, owning session and form ID.
Confirmed replies, cancellations and refreshed pending-form lists release settled drafts.
`question-keys.ts` maps compact shortcuts to actions. `question-prompt.tsx` owns DOM focus, textarea sizing
and the question collapse control. A collapsed request shows the current question and progress. Expanding it
restores the same step, selections and custom editor. Each new request starts expanded.
With focus in an expanded question, press **1–9** to select a numbered answer. The custom answer takes the next
number when one is available. While editing a custom answer, digits enter text. From a later step, **⌘[** on Mac
or **Alt+Left** on Windows and Linux goes back to the previous question, including when the header or timeline
has focus. A fresh Back press on the first step stays available to the browser or embedding host.
The `session-question-dock.tsx` and `session-permission-dock.tsx` boundaries retain form-field filtering, label
fallbacks, compact translations and the existing callbacks. Each request mounts a fresh question widget.
Scalar/multiselect payloads, unanswered-field omission, custom-answer trimming and deduplication, Escape and
modifier-Enter behavior are preserved. Package-local browser fixtures render the production widgets; run
`bun run test:components` from this checkout to exercise them without a backend.

The local `session/requests/session-elicitation-dock.tsx` displays MCP input requests from the active session
and its descendants. Directory-wide requests appear after those requests and show the active directory.
`elicitation-machine.ts` applies field edits and derives visibility, completeness and typed answers in field order.
`elicitation-controller.ts` keys drafts by the pending request object so edits survive dock remounts and
failed submissions. URL requests open through an explicit link and settle on Submit,
Dismiss or a server event. The dock uses the public `DockPrompt` shell and UI controls. Its replies use the
compact form lifecycle, including the owning directory on writes to a directory-wide form.

Web-search consent follows the main app’s `session/requests/{websearch,websearch-machine}.ts` boundary.
The pure `selectWebSearchDockView` selector chooses the status and available controls. A failed provider
lookup leaves **Retry** and **Don’t use search** available on the consent form. The dock supplies the labels.
The compact dock sends **Any** and **Don’t use search** in one reply. For a named provider it waits for the
server to accept `choose` before answering the same session’s provider form. Both the event stream and the
request store can supply that form. If it is still missing after acceptance, 7777 reads pending forms once
through the public `session.form.list` API for the originating session, including child sessions.
If the chosen provider disappears, the dock asks the user to confirm a replacement. The handoff releases the composer after 10 seconds if the
form never arrives. Provider-list reads and replies have 15-second deadlines. The compact dock keeps its
existing shell, translations and composer placement.

Permission notifications follow the main app's `shell/notifications/{machine.ts,notification.tsx}` boundary. The
local machine scopes deduplication to the runtime activation and keys attempts by session and request ID. The
driver translates the alert, tries the desktop host first and falls back to browser permission. Before delivering
a delayed alert, it checks that the attempt is current and the request is still pending in the active tree. A refresh
retires earlier attempts and may notify again for the first pending request. Replies and runtime disposal prevent
stale delivery. Integration coverage stays in `session/requests/permission-sync-compact.test.ts`.

See [Code Layout Parity Review](docs/code_parity.md) for the module-boundary comparison with
`<repo-root>/packages/thape-web/app` and the intentional compact-app differences.

Persistence follows the main app's `runtime/persistence/storage.ts` and `runtime/server/persistence.ts`
boundaries with package-local implementations. The compact storage adapter is synchronous; drafts, history,
settings, language, and model/session preferences share it while retaining their existing keys and formats.
Model preferences and accepted-prompt history use its local `persisted` store helper, following
the main app's storage boundary. Solid setters save synchronously without subscribing callers to serialized fields;
initial reads do not rewrite storage. Consumer-owned readers and writers retain recovery, limits, and error handling.
This compact helper stays in `storage.ts` because it has no separate asynchronous hydration or save scheduler.
Model preferences use the main app's `ModelState` schema boundary in `runtime/server/persistence.ts`; selection,
visibility and config types derive from those local schemas. Global and per-session model choices now share that
module's schema-based readers and writers, leaving session identity keys in `storage-compact.ts`. The compact-only
per-session format stays here rather than in the main app's `providers/models/selection.tsx`, so storage recovery
does not import the selection controller. Recovery preserves existing keys, extra legacy session/model fields,
partial config defaults, explicit Default variants, and independent mutable values while dropping invalid entries.
The local `Persistence.array` accepts a fresh fallback factory for compact provider defaults. Catalog and visibility
operations remain in `providers/models/models.tsx`. `providers/models/selection.tsx` owns shared scoped choices,
the persisted global fallback and server acknowledgement; it does not import the composer controller.

`runtime/i18n/language.tsx` owns `UiI18nBridge`, matching the main app's language boundary while `app.tsx` composes
the provider tree. Ordinary, plural and synchronous translations reuse the public `resolveTemplate` formatter and
parameter type from `@opencode/ui/context/i18n`. Locale detection, the `opencode.7777.language` plain/legacy formats,
English fallback and eager English/Chinese dictionaries remain local. The compact adapter keeps `zh-CN` formatting,
its document language and cookie updates, and synchronous language switching without importing app source.
The public UI dictionary supplies question hints, clear and close buttons, composer actions, and queue delivery labels.
Compact tooltips retain their deployment-specific wording. Application translation calls accept known keys,
and unknown permission actions keep their existing description and notification fallbacks.
The compact `runtime/i18n/language-context.ts` keeps the provider identity stable across translation hot updates.

`providers/models/configured.ts` resolves the global fallback when the catalog loads. It tries the saved selection,
then the source-configured default, then server defaults in catalog order, then the first catalog entry.
Exact catalog IDs take precedence over unambiguous legacy API IDs.

The local `providers/models/selection-machine.ts` selects the model and its variant together. An available unsent
choice for the active scope takes priority over the session's model for the current agent, followed by the global
fallback. An explicit **Default** belongs to its model. If the catalog drops that model, the next available choice
supplies its own variant. Visibility filters picker results and recent-model cycling while allowing a hidden model
to remain active. The editor and submission both use `composer/selection.ts` for variant resolution and cycling.
Scoped choices and pending acknowledgements outlive individual composers.

The picker uses `@opencode/ui/model-search` for matching. The provider mark and external links use
`@opencode/ui/opencode-logo` and `@opencode/ui/external-link`. The manager keeps its dialog styles in
`providers/models/manage.css` and shares the base settings styles.

The model manager follows `providers/models/manage.tsx`, `providers/models/provider-group.tsx`,
`providers/catalog/console.ts`, and `settings/{list,row}.tsx`. Console integrations nest under an OpenCode Console
section with the workspace name; direct providers keep their own sections. The catalog adapter preserves
`integrationID` and `canonical` for grouping and icons. Workspace detection uses the full model catalog, so a search
that hides the root model retains the Console group. Direct providers, the Console workspace and its nested
providers use the public `@opencode/ui/collapsible` trigger and content. The manager expands matching sections
during search and restores their prior state when search clears. Each provider switch stays available beside
its disclosure trigger. Switches affect the full catalog during search and retain visibility defaults
for future models. The selector and manager share their existing ordering through the local `providers/catalog/order.ts`.
The composer uses package-owned provider icons and restores editor focus after model selection or Escape. With
`manageModels` enabled, the selector stays available even when every model is hidden. Portal styles remain scoped
to the model dialog for embedded hosts.

With `manageModels` enabled, **Connect provider** lists the integrations advertised for the active directory.
It supports API keys, browser and code OAuth, server-run commands, external credential sources and
provider-defined forms. Environment settings show the variable names and their status. Saved accounts can be
added, activated, renamed or removed. Account changes affect the server and can apply to other directories.
After a connection succeeds, choose an available model to use it in the current composer. **Refresh models**
checks again when a workspace publishes its models later. Closing the dialog preserves the current draft and
the user's visibility preferences.

The model selector's open state in `providers/models/select-dialog.tsx` also controls its ChatGPT-plan footer.
Opening the picker with an OpenAI model selected reads the public client's integration catalog for the current
directory. The first connection must be an OAuth credential to show **Using ChatGPT plan** and **Manage usage**.
`providers/catalog/integrations.ts` uses a Solid resource to track the latest read and the existing event stream to
refresh on connection changes or reconnect. While a read is pending or failed, model selection stays usable.
Reopening retries. The footer also works when `manageModels` is disabled.

Model picker headings now reuse `ProviderModelIcon` and the Console catalog helpers for short provider names and
workspace badges when the same provider is also connected directly. Label resolution uses the full catalog, so
search and visibility filtering cannot hide the workspace identity. This presentation logic stays in
`providers/catalog/console.ts`; free-model classification follows `providers/models/models.tsx`. Model management
uses the shared `TextInput` clear action, including its focus behavior, without a separate button or positioning CSS.
`providers/models/tooltip.tsx` keeps the compact layout used by the picker; the unused legacy layout and its provider
name heuristics are removed. Model tags, input ordering, optional reasoning information and locale-aware limits remain.

The compact model picker in `providers/models/select-dialog.tsx` uses the same public `@opencode/ui/search-list`
as the main app's desktop model dialog. A non-modal `@opencode/ui/popover` anchors it to the composer. The list
owns provider sections, combobox IDs, active rows, arrow wrapping and keyboard scrolling. The picker supplies
model visibility and provider order, with a 220 px cap on the results. Opening highlights the current model when
visible. Editing or clearing search highlights the first match by model name. Arrow keys then follow the displayed
provider order, including Ctrl/Shift with Up or Down. A checkmark identifies the selected model while browsing.
When `manageModels` is enabled, **Manage models** sits below the results and is reachable by Tab or click, even
when no models match. Enter in an empty result list keeps the picker open. Selection and Escape return focus to
the composer. Clicking outside leaves focus on the clicked control.

In a root session, **Use a free model** and **Switch model** on a budget notice open this same picker when
model selection is available. The local `session/composer/timeline-actions.ts` adapter supplies the action
to `@opencode/session-ui`, which renders and translates the notice. You choose the replacement model.

Recent-session search in `home/sessions/view.tsx` uses the public `TextInput`, `MenuScroll` and `createTypeahead`
directly. It retains plain-arrow navigation, IME and repeated-Enter guards, and server paging. Both pickers have
rendered coverage in `component-tests/pickers.spec.ts`.

Recent-session search follows the main app's `home/sessions/search-machine.ts` boundary. The compact version
plans reads for one directory at a time. A full session ID triggers an exact lookup alongside the first title page.
The picker keeps a separate exact match even when the server returns 12 title matches, so Load more can resume at
the server cursor. After filtering duplicates, the current session and rows from other directories, the next
read asks only for the number still needed.
`home/sessions/index.ts` runs those reads under one 30-second deadline. The query driver owns the 200 ms debounce
and cancels reads when the picker closes or its source or query changes. The load machine retains the last
published cursor and rows for Retry.

The compact-only `home/sessions/directory-sync-recent-compact.ts` uses the same page loader for the background
directory snapshot. These rows supply known parents for request routing and neighbors for session deletion.
Each refresh uses the active session or draft's client and supersedes the previous
read. A failure keeps the last successful list and gives the error banner a retry for that directory read. Switching
sessions or drafts retires the outstanding read and its retry action.

Recent-session ordering, calendar-day grouping and display labels now live in `home/sessions/records.ts`, following
the main app's record boundary. Controllers and views no longer import the directory-sync adapter for presentation
helpers. The header region supplies the active agent's fallback title; record helpers remain independent of runtime
state. Activity ordering (including ID ties), local dates, invalid-date fallback, twelve-row pagination and full-history
search are preserved. The existing grouping and ordering tests now live in `home/sessions/records.test.ts`;
`controller.test.ts` retains coverage for selecting the latest record and rejecting stale selections.

The compact `composer/editor/suggestion-popover.tsx` owns the suggestion list, viewport sizing and history preview.
It uses public `MenuScroll` for the popup scrollbar, including the viewport shared by inline slash and mention suggestions.
Command, prompt-history, model and recent-session search use `shell/commands/picker-search-field.tsx`.
The adapter wraps public `TextInput` and restores focus to the field on Clear. Each picker supplies its own query,
keyboard navigation and dismissal. Composer search cancels its initial focus frame if its field unmounts.
The compact popup keeps the 28 px search row and partial next-row hint.

`composer/editor/interaction.ts` also delegates active-row reconciliation, wrapping and selection to public
`@opencode/ui/typeahead`. Its list and option IDs connect each listbox to the editor for inline suggestions or to
the focused search combobox for command and history search. It receives only selectable rows, excluding file
results while their replacement search is pending. Query edits reset the highlight. Catalog refreshes preserve a
matching row and removed rows fall back to the first result. The adapter keeps Tab completion, Ctrl+N/P,
modified arrows, IME Enter handling and keyboard reveal. Escape and Ctrl+G dismiss suggestions before stopping
a run, and an empty popup consumes Enter/Tab.
The local `composer/suggestions/machine.ts` retains popup modes, queries and draft effects without a second active-row
state. This intentionally uses the existing shared controller within the main app's editor/suggestions boundaries;
no app source or new shared exports are needed. `component-tests/composer.spec.ts` owns the former machine arrow-loop
contract through rendered controls, plus hover/refresh behavior, context completion and command-menu draft/focus
preservation.

The local `composer/editor/mention-search-machine.ts` tracks one search at a time. Its compact driver in
`composer/editor/mention-search.ts` runs the timers and cancellation that previously lived in `interaction.ts`.
The editor creates independent file and session searches. Each waits 150 ms and allows ten seconds for the
request and decoding. Closing the menu or changing the search, draft, session, server, directory or data source
retires the corresponding attempt. Reopening the same query starts fresh. Immutable snapshots stay outside
Solid stores. The public `useFilteredList` receives synchronous rows, so one slow or failed search leaves the
other results, skills and agents available. `workspaces/files/model.tsx` retains its cancellation, status,
50-result limit and path deduplication.

Session matching follows the main app’s `composer/session-match.ts` boundary. A bare `@` uses the recent-session
snapshot. In `composer/model.ts`, the current session or draft client searches up to 50 titles by first word or
looks up an exact ID. Later words filter the same results locally. `composer/suggestions/catalog-compact.ts`
merges them by ID with recent sessions, ranks consecutive word prefixes and shows up to five other unarchived
root sessions in the directory. Search results stay local to the editor. Drafts and history keep the displayed
label and ID. `composer/request.ts` uses `@opencode/util/session-mention` to send the ID and adjust subsequent
mention ranges. `composer/prompt.ts` restores explicit session tokens from messages and queued prompts.

Composer DOM synchronization follows the main app's `composer/editor/{dom,machine}.ts` boundaries with local
implementations. The editor compares inline text and mention targets before rendering instead of skipping the next
store update after input. Attachment-only changes preserve the DOM, caret and native undo/redo, while in-place store
edits still update the editor. A two-state machine retains browser-created blank lines for the local input echo and
allows a subsequent explicit clear. The compact parser keeps its existing Unicode offsets, block/newline rules and
file metadata; matching mention nodes receive the latest URL, selection and source without replacing the node.
`component-tests/composer.spec.ts` owns caret, undo/redo, reactive updates and blank-line behavior; `dom.test.ts` covers
text-run matching and mention identity/metadata. No shared-package changes or app-source imports are required.

Suggestions and recent-session results use `@opencode/ui/menu-scroll` directly. The model picker gets the same
scroll viewport through `SearchList`. All three have an overlay thumb on pointer devices and native scrollbars on
touch devices and in high-contrast modes. Recent-session keyboard reveal uses the viewport ref. The 220 px
model-list limit, recent-session height cap, and composer suggestion boundary sizing remain local.
The composer editor keeps its native scroll container,
reserving the shared scrollbar width and compensating its end padding so long drafts keep the same text wrapping.
The editor owns caret reveal, popup sizing and focus restoration. The attachment strip and toolbar also declare
nested scroll ownership. Only the timeline keeps
`ScrollView` for its keyboard navigation and custom thumb. No main-app source or new shared exports are required.

When the directory enables `experimental.todo`, a working session can show its current task and completed count
above the composer. A **+N** badge counts other tasks in progress. Open the control to inspect the full list.
The list follows the current task as the agent updates its plan. It is read-only. Finished and cancelled tasks
are crossed out, and only completed tasks increase the count. The control disappears when the plan has no
remaining work, the session goes idle or a blocking request needs the space.

`session/composer/todos.ts` reads the latest completed `todowrite` from the visible nine-dialog window after undo.
A new completed write replaces the whole plan, including an empty list. `region.tsx` checks the directory setting
through the public client only when there is unfinished work. The last configuration document with an
`experimental` block determines the setting. A missing or unavailable setting keeps the control hidden.
`todo-pill.tsx` uses the shared popover and scrolling controls alongside the existing queue.

File-tab persistence follows the main app's `shell/state/layout.tsx` boundary with a package-local implementation.
It restores tab order and selection per server, workspace directory, and the desktop tab's configured session
storage namespace. Sessions in the same workspace share tabs. Temporary-preview status stays in memory; after a
reload, restored tabs are retained. The compact layout uses the local storage adapter without a router or imports
from `packages/thape-web/app`.

PLM project selection follows the main app's `my-todo/{project-selector,select-project-dialog}` boundaries.
The selector receives its server and project through props. The local `project-selector-compact.tsx` adapter connects
the single active session to `runtime/server/sync-project-compact.ts`, which owns project reads, saved updates,
and `project.updated` events. Changing server or project disposes the previous scope; sessions in the same project
reuse it. Failed reads expose Retry, and late reads or saves cannot overwrite a newer project update or close a
replacement dialog. These modules use `@opencode/client` and package-local code; they do not import `packages/thape-web/app`.

After a successful transcription, `session/composer/meeting-actions.tsx` offers **Generate minutes**
in the current session. Meeting shortcuts use the normal composer submission path. When there is
an unsent draft they append an editable instruction instead of submitting the draft.
**Preview minutes** opens the latest completed HTML attachment in a sandboxed dialog. The
preview allows the template styles and blocks scripts and external resources. **Download HTML**
saves the attached document without the preview wrapper. The other meeting actions ask the model
to check decisions, extract confirmed tasks, draft PLM work packages in chat or reformat the minutes
as a strategic overview, formal minutes, an action board or a decision follow-up report.
Changing layout requests a new file. Drafting work
packages does not authorize PLM changes.

The meeting-only recorder stays in `src/session/header/recorder-control.tsx`. Stop saves
`record_<timestamp>.mp3` in the selected workspace before calling transcription. In a new draft,
the first saved recording creates a session and retains the unsent composer contents.
Failed saves retain the audio for another Stop attempt and block Start until it is saved. After
a successful save, Stop is disabled even if transcription fails; drag the saved MP3 from the
file tree into the composer to transcribe it manually. The saved path appears in the recorder status.
Rune saves `record_<recording ID>.mp3` directly in the Meeting workspace. Recording Stop
shares the reserved interrupt capacity. Only the first successful save initiates automatic
transcription. Rune checks the returned message in the selected conversation. If the
outcome is uncertain, check that conversation before manually retrying from Files.
Status can retry release of a saved recording without transcribing again.
The server's `audio.recording.release` endpoint frees the retained MP3 only after the write succeeds;
this requires a server build containing that endpoint. Cleanup failure leaves the saved file intact
and does not prevent transcription.

Queued-prompt undo, editing and reordering follow the main app's `session/composer/{queue,queue-machine,queue-panel,queue-panel-machine,controller}` boundaries.
The local queue panel machine translates pointer and keyboard drops from stable display keys to captured inbox IDs.
The panel handles drag sensors, focus, scrolling and announcements.
The queue machine projects the preview and attachment count for each inbox item. The controller keeps the
focused action with its row across inbox refreshes and maps reordered prompts to their replacement inbox IDs.
The local implementation restores text, inline attachments and file, agent, skill and session mentions into the single
persisted draft. Historical and queued prompt reconstruction share the package-local `composer/prompt.ts`
boundary; the queue controller retains cancellation, draft merging, and activation guards. This shared local
restoration helper intentionally replaces the main app's separate queue conversion. Hidden context without a
mention and malformed queued mention ranges stay queued because the compact draft cannot preserve them.
The local queue machine owns the operation and attempt; its driver listens to the originating runtime's events.
Undo restores once after HTTP success or an explicit cancellation event. A delivered event settles without restoring,
and a missing inbox row alone cannot confirm cancellation. Queue writes retain the transport's 60-second header
limit. Failures schedule the existing runtime refresh without replaying mutations. Session changes or disposal
settle the old caller and detach its listener. Late responses cannot modify another activation or its draft.
Queue cleanup checks for a live edit before restoring a draft so a detached client cannot leave a readiness warning.

Editing temporarily loads a queued row into the composer and keeps the prior draft, caret, and retry state.
`composer/queued-prompt.ts` builds replacements from editable mentions, attachments, and cards. It carries forward
opaque notes and context from the original payload. The local `session/composer/queue-edit.ts` driver replaces the
edited suffix through the public client, admitting copies in order before cancelling the originals. It withdraws
copies after a failed admission and verifies removals against inbox events or the transcript. A potentially
delivered replacement retires the edit so the composer cannot send it again. Session changes retire the edit with
its original activation.

The compact queue uses the same local driver for reordering. It keeps the common prefix, admits copies of the
changed suffix in the requested order, then withdraws originals from the tail of the previous order. A fresh
inbox read checks for concurrent changes before the first original is withdrawn. The panel uses dnd-kit for
pointer and keyboard sorting within the list.

History actions follow `session/{revert,revert-machine}.ts`. One signal holds the local machine's immutable snapshot,
including whether the mutation is awaiting confirmation or has committed and is refreshing history. Its 30-second
bound settles callers even if a transport ignores cancellation. Timeout or failure before confirmation reconciles
through existing session and history reads; neither automatically repeats the write. A confirmed boundary and
restored draft survive refresh failure or timeout. Shared history loading keeps its own ownership and guards.
Switching sessions, including reactivating the same ID, releases action-owned controls and rejects stale effects.
The compact loaded-history navigation and draft-change checks remain local; no routed prompt cache is introduced.

`composer/prompt.ts` also owns conversion between the compact persisted draft and editor parts, following the main
app's prompt-conversion boundary. Draft restoration and attachment insertion share one attachment conversion;
`composer/state.ts` owns reactive state and change notifications. The compact URL/range storage format remains
local, including legacy blob IDs, absolute file URIs, mention validation, and isolated snapshots. Existing state,
prompt, submission, queue, revert, and persistence tests cover these conversions through their consumers.
One range validator now serves draft, message and queue restoration: drafts skip mismatches, historical display text
can relocate mentions, and queue undo rejects invalid context. Draft ties retain stored order; transport ties prefer
shorter ranges. Validation copies references before sorting and restoration keeps them isolated from mutable stores.

`composer/schema.ts` follows the main app's schema boundary for text, agent, skill, and inline attachment parts.
`composer/types.ts` re-exports their inferred types and extends the stored file reference with editor-only metadata,
removing duplicate field definitions. The compact draft and history formats retain their existing validation,
recovery, field order, and mutable decoded objects; file selections and source metadata remain editor-only.

Composer suggestions follow the main app's `composer/model.ts`, `composer/editor/`, `composer/suggestions/`, and
`composer/client-slash-command.ts` boundaries. The package-local `composer/catalog-compact.ts` reads commands, skills, and agents from the active
runtime's shared location resources and retains independent loading/failure states. Owned Solid resources now
track those reads instead of a parallel status store and generation counter. Changing or clearing the source disposes
the previous observations, while the public client's shared reads and cache remain available to other consumers.
The adapter owns its cleanup; render-time status reads cannot suspend the composer or throw a catalog failure into
its boundary. Retry, partial failures and live catalog updates retain their existing behavior. The local adapter stays
separate from `composer/model.ts` because 7777 has no main-app workspace provider to own initial catalog loading.
`catalog-compact.test.ts` exercises the real Solid browser lifecycle; the composer browser fixture covers typing and
suggestions while a catalog is pending, failed and retried. Providers and models use the
same resources, with the explicit server-default-model read first and compact selection/visibility rules afterward. File search follows the
main app's `workspaces/files/model.tsx` and `workspaces/files/path.ts` boundaries with a package-local search controller
and URI helpers. The compact-only `workspaces/files/search-machine.ts` owns request attempts and ready/loading/failed
transitions, following the main app's separate file-lifecycle machine pattern. The model runs requests and uses the
public `@opencode/util/abort` helper; its reactive status is derived from the machine, without a separate version counter.
Clearing or replacing a search rejects late successes and failures, including repeated queries in the same directory.
The meeting file panel and composer each create a controller. The panel requests up to 200 files and refreshes
its active filter on workspace events or Retry. Composer mentions request up to 50 files and directories and
deduplicate paths. Cancelling or clearing either search affects only that consumer. The search lifecycle has
coverage in `workspaces/files/model.test.ts`.
File, skill, agent and session mentions persist in drafts and accepted-prompt history. Prompt and command
requests use offsets in the outgoing text.
Agent suggestions exclude hidden and primary-only agents.

`composer/suggestions/catalog-compact.ts` owns the compact catalog-to-suggestion conversion. It gives local and
server slash commands one row builder, deduplicates resolved triggers, and constructs skill, agent, session and file
mentions without importing the runtime store. File suggestions, tree drops, and **Add to prompt** use
`composer/file-reference.ts` to pin the file URI when the reference is created. Tree actions use native workspace
path resolution and suggestions use the search result's workspace. Both use the public `@opencode/util/path`
encoder, also used for the tree's drag URI. The main app keeps these projections in `composer/model.ts`;
7777 deliberately separates them so its model only wires location resources, editor actions and submission.
Catalog order, labels, agent filtering and original-directory file URLs remain unchanged. The local projection
tests cover command collisions and mention payloads through draft restoration and request construction.
Attachment IDs now use the public `@opencode/util/uuid` helper, including its insecure-origin fallback.
The duplicate local helper and unit tests are removed; `packages/util/src/uuid.test.ts` owns UUID behavior,
and `composer/attachments/attachments.test.ts` retains coverage of attachment insertion without `randomUUID`.

Session JSON export follows `session/commands/{export,export-machine,export-session,use-session-commands}` and
`composer/client-slash-command.ts`. The public client's `session.export` transfer API supplies the complete saved
transcript, independently of the compact timeline's nine-dialog window. The browser download uses the native
`{ info, messages }` transfer shape with pretty JSON and a safe title-based filename (falling back to the session ID).
The shared UI toast reports preparation, download initiation or failure; concurrent export requests are ignored
until the current one finishes. Local `/export` takes precedence over a same-named server command and never submits
a prompt or changes model/session settings. Inline execution preserves attachments; choosing it from the Add menu
preserves the existing draft and mentions. It needs no app imports, host command provider or native save dialog.
The compact `session/header/session-options.tsx` menu serves the current session and recent-session rows.
Its `session/session-copy-menu.tsx` submenu follows the main app's module boundary and uses the public
`@opencode/session-ui/copy` clipboard helper. It reads the value from the selected session before the menu closes.
Rename follows `session/commands/rename-session.ts`, which saves the title and reconciles the active session and
recent list. Delete follows `session/delete-machine.ts`, which tracks the selected session and admits one write
per confirmation. Both menus use the compact `session/commands/session-actions.tsx` dialog driver for form state,
focus and inline errors. Its `session-write-compact.ts` helper accepts HTTP success or a matching server event
within 15 seconds. A confirmed write keeps its original target if the dialog closes during navigation.
The header, recent-session rows, context dialog and slash command share one screen-owned exporter.
It captures the selected session and continues across navigation. Its machine bounds fetch and response
decoding to 60 seconds, then reports failure and allows another export. Timeout or owner disposal dismisses the
loading toast, aborts the read and rejects late download effects; disposal is silent. The command hook only delegates
to this driver. Notifications use the active language provider, including hosts without preference storage;
missing locale keys retain the existing English fallback. Disposal during synchronous state or notification updates
settles the caller, prevents unsent requests and suppresses completion notifications.

`composer/request.ts` derives transport fields from the public client's `SessionPromptInput`; prompt and slash-command
submission pass through that single payload builder. `composer/adapter.ts` reuses `SessionInboxDelivery` for queue/steer.
Draft schemas, trimming, mention offsets, file names/URIs, optional-field omission, and submission lifecycle stay local
and unchanged; no app source or additional dependency is needed.

`composer/editor/editor.tsx` owns editor presentation, attachments, menus, suggestions, and submit controls.
`composer/editor/dom.ts` owns DOM rendering, mention parsing, clipboard text insertion and cursor helpers.
Editor and attachment paste share line-ending normalization and native insertion. The editor keeps a single native
undo step for multiline text, escapes HTML, and falls back to replacing the selection with one text node and input
event. Attachment routing retains its file-first policy, native clipboard images and draft-based large-text fallback.
Caret reveal after paste also lives in this DOM boundary; the renderer only schedules it after insertion.
Caret reads, attachment capture, restoration, and focused re-rendering follow the
main app's handling of `<br>` line breaks and atomic mention pills. Restoration handles nested inline text and empty
drafts without placing the caret inside a mention. Literal zero-width characters remain part of the compact draft's
text and offsets.
Attachment capture keeps a stored draft cursor when available; otherwise it uses the selection start, including for
backward selections. An absent or external selection retains the attachment controller's zero-offset fallback.
DOM regression tests use a test-only `happy-dom` dependency; runtime code has no dependency on the main app.
Mention parsing preserves original metadata before updating content and offsets. File selections derive their line
fields from the public `@opencode/session-ui/comment-card` contract and retain local character offsets.
`composer/prompt-parts.ts` owns prompt text extraction, insertion, mention replacement, attachment removal and cloning.
Draft restoration, DOM parsing and accepted-prompt history share its text/mention builder and offset calculation;
editor actions use the same offset calculation while retaining separate text parts. The builder preserves UTF-16
positions, significant whitespace, empty drafts and mention metadata. DOM traversal and caret behavior remain in
`composer/editor/dom.ts`; retry handling and persistence notifications remain with state and editor actions.
History retains its normalization, deduplication, byte budget and stored format. This compact implementation stays in
the existing prompt-part boundary without app imports or new shared-package exports. Regression coverage includes
recalling and editing Unicode text beside file/agent mentions without changing the saved history or file metadata.

Composer mode and history recall now follow the main app's `composer/suggestions/machine.ts` and
`composer/editor/interaction.ts` boundaries. The persisted draft owns mode; machine commands request changes,
and the controller's `mode()` accessor supplies rendering, keyboard handling and history selection. One immutable
signal snapshot owns interactions. Its explicit idle/browsing history state replaces separate index and saved-draft
fields; pure transitions decide eligibility, entry changes and restoration. The driver retains DOM selection checks,
metadata capture/restoration, prompt cloning and caret placement. Saved drafts stay outside mutable Solid stores.

Plain-arrow recall continues after editing a recalled entry. Prompt history search uses the suggestion popup and
filters a snapshot of accepted prompts by text and attachment filename. Highlighting previews a row in the picker.
Choosing the row restores its prompt parts and cards through the history driver. Draft-scope or session replacement
retires both recall and search. The scope accessor works independently of attachment configuration. Delayed editor
focus shares one cancellable frame across commands, history, model dismissal and attachments. New requests replace
older frames. Typing, owner changes and disposal cancel them. Callbacks recheck the captured editor, session, draft
scope and store. Attachment focus also checks whether a dialog is active. Rendered contracts live in
`component-tests/composer.spec.ts`; transition and driver suites cover snapshot isolation and ignored stale frames.

Suggestion sizing now follows the main app's `composer/editor/editor.tsx` boundary. The session screen passes its
timeline viewport through `session/composer/region.tsx` and `composer/composer.tsx`; the editor observes its height
only while a menu is open. Menus reserve visible conversation space, keep fixed-height rows and a partial next-row
hint, and adapt when the window, draft or request dock changes size. Search, keyboard selection, empty states and
draft contents retain their existing behavior. Missing or detached boundaries use the normal capped height.
This local implementation uses the browser's `ResizeObserver` without an additional dependency.

Attachment and file-comment removal share a local button in `composer/editor/editor.tsx`. It uses the public UI
package's `hover-reveal` utility, matching the main app's touch visibility, and also reveals the control on keyboard
focus. Mouse hover behavior, labels, removal callbacks, and hidden/disabled controls retain their existing behavior.

Image attachment previews use the public `@opencode/ui/image-preview` component, connected in `composer/model.ts`
through the editor's existing attachment callback, matching the main app's boundary. Thumbnails are named buttons
that open with a click, Enter or Space; the shared dialog handles dismissal and focus return. Previewing keeps the
draft intact and reads its existing inline URL. PDFs and text files keep their attachment cards and removal behavior.

Compact differences remain intentional: inline attachment URLs and file-type filtering,
file comments, disabled controls, optional queue editing, and provider icons.
Upload progress and authoring path attachments or plugin notes belong to the main app's composer.
All implementations stay package-local or use public shared-package exports.
Markdown parsing and sanitization dependencies belong to the shared UI packages; 7777 no longer declares unused
direct dependencies on `marked` or `dompurify`.
The PLM meeting prompt omits the direct file picker and its Mod+U shortcut. Its **+** menu offers Commands, Context
and Prompt history when accepted prompts are available. Users can reference workspace files, paste or drop
attachments, and restore drafts.

`runtime/platform/file-picker.ts` owns the compact attachment format policy used by composer validation and desktop
extension filters. It uses the public `@opencode/session-ui/pierre/media` helpers for declared MIME and filename
extensions. Compact format entries supply MIME lists, native filters and image/PDF/audio filename fallbacks. Bounded
text-content detection also lives here. Exported lists are frozen and picker calls receive copies, avoiding mutable
options shared with the host. The PLM composer uses the paste and drop entry points in
`composer/attachments/attachments.ts`, which prepares attachments and retains files already added when a later read
fails.
`runtime/persistence/drafts.ts` snapshots inline attachment content once, so a file from disk or the clipboard only
needs to remain readable until its data URL is ready. On secure origins it hashes the bytes of that URL with
SHA-256 using the public `@opencode/util/base64` decoder. Browsers without SubtleCrypto retain random 16-byte
IDs. The browser supplies the MIME header, and the existing draft format stores the URL and lowercase hex ID.
Draft restoration and queued-prompt requests use the same data URL constructor in `runtime/persistence/base64.ts`
for files whose bytes are already encoded.
Cancellation during the read or digest discards the pending attachment. Admission checks, duplicate detection
and the embedded drop scope stay in the composer.

Finder audio drops (MP3, M4A and WAV) use `composer/attachments/destination.ts`, matching the main app's destination
boundary with the compact server SDK. The adapter passes the original `File` directly to the binary write.
The server-info lookup and file write both receive the preparation signal. Cancelling during lookup skips the write.
Each import saves a separate copy under the server's temporary uploads directory
and inserts its absolute path as a file mention for the agent's tools. Audio bytes stay out of inline draft storage and
model media input, so models without audio input can still use transcription tools and large recordings avoid the
prompt attachment size limit. Existing image, PDF and text attachments retain their inline handling and embedded scope.
Attachment completion checks the captured composer identity before changing the draft after a session switch.

The compact composer uses `@opencode/ui/motion/presence` for drag-and-drop feedback and alternate delivery controls.
The shared lifecycle owns visibility, retained values, and minimum-duration attempts. Completed or cancelled CSS
animations and transitions release their element. Missing events fall back to the computed duration plus 50 ms
of grace, using a 250 ms base for animations with no duration. Reappearance, element replacement, identity
changes, and disposal retire the previous exit.

The compact-only `shell/commands/menu-dismiss{,-machine}.ts` adapter owns deferred close work for the model
picker. Like the main app's model drawer it bounds close-before-action work, here at 600 ms,
while retaining the compact two-frame focus-settlement delay after detachment. Each gesture captures its original
element and opening attempt. Reopening, draft/session replacement and disposal cancel old callbacks and scheduled
work; a late model-manager import also checks that captured ownership. The Add menu uses the same adapter to
preserve search focus when opening prompt history. Outside-click focus, keyboard
navigation and search behavior remain owned by the existing public Menu/Popover/SearchList controls.

Attachment preparation now follows local `composer/attachments/{preparation-machine,preparation}.ts` boundaries.
The main app's upload lifecycle is the structural reference; PLM keeps image, PDF and text files inline and stages
audio through its temporary-file destination without a global upload service. One machine owns each gesture's
attempt, picker/preparation phase and completion. The driver owns timers, cancellation and caller settlement.
`PromptState.scope` is an ephemeral token replaced on reset or restoration, so navigation (including returning to
the same session), draft replacement and
disposal retire pending work without writing files or errors into another draft. Ordinary typing keeps its scope,
and completed files append to the latest draft and retain its current caret.

The composer shows the public `Loader` and **Cancel pending files** during preparation. Sending, including Enter
and alternate delivery, waits for every active preparation; blocked send attempts are not replayed automatically.
Typing, attachment removal, navigation and Stop stay available. Cancellation retains completed attachments. Each
batch processes files in order and stops on failure, without cancelling independent batches. A 60-second inactivity
deadline starts when files are selected (or a native clipboard read begins) and renews after each processed file.
Time spent choosing files is excluded. Timeout reports one localized error and permits a fresh attempt.

The package-local picker bridge reports selection before native reads and completion before token cleanup. It
releases each token once, including selections returned after retirement, and skips subsequent reads after
cancellation. Native reads that cannot be physically aborted settle locally; their late results are ignored.
The desktop RPC contract and persisted draft/history formats are unchanged. FileReader work accepts cancellation;
hashing and other non-cancellable reads cannot publish retired results. Browser picker events retain their opening
scope, and focus return rechecks ownership after menu teardown and at the animation frame. New attachment labels
use the existing English fallback until translated. Machine/driver tests, the existing platform and editor suites,
and the composer browser fixture own these contracts.

The compact runtime now uses explicit lifecycle machines for startup, runtime attachment, active reads, session
switching, catalog loading, and the New session action. Finite read admission shares the local
`runtime/server/load-machine.ts`; this deliberately stays compact-specific rather than adopting the main app's
multi-server registry and workspace cache. The local `runtime/server/server-sync/{connection,machine}.ts` modules
own the event stream. `refresh-machine.ts` owns hydration, debounce scheduling and one coalesced follow-up pass. Promise resolvers,
controllers and timers stay in their drivers. Machine snapshots use immutable values outside Solid stores;
UI busy/loading fields are projections. Switching away and returning creates a distinct owner.

An active session reconnects its event stream after EOF, a transport error or 45 seconds without bytes.
Keepalive comments renew the deadline. Repeated failures back off from one second to 30 seconds. Switching
sessions or disposing the page cancels the pending retry and the previous subscription. The first server greeting
on each connection refreshes messages, forms and permissions. A permission asked while the stream was down
appears in the dock, and a request answered elsewhere disappears. Reconnecting preserves notification history
for requests already announced in this activation.

`session/commands/use-session-commands.tsx` owns the compact command context. The implementation lives in
`session/commands/session-commands.ts` and `AppInterface` supplies its value. The context has only a type
dependency on those commands, so a Vite update to the session services preserves the mounted context identity.

`runtime/server/read-client.ts` wraps the catalog, session, inbox and message reads used by shared `createData`
in drafts and active sessions. It uses `operation.ts` to bound response decoding and checks cancellation again
before returning the result. A stalled read releases its cache entry for Retry. The active-session adapter in
`data.ts` adds session revision checks, message-page reconciliation and shell inventory routing. Shared catalogs
use their data owner's lifetime. `read-errors.ts` supplies the compact error banner's localized Retry action.
Startup, activation, catalogs and each hydration pass have 60-second deadlines. Retry keeps the current target,
loaded transcript and unsent draft. The initial 36-record hydration and latest-nine dialog window remain bounded.

`composer/{machine,submit}.ts` follows the main app's submission machine/driver boundary locally. Each send
claims its owner before asynchronous work and captures prompt content, attachments, selection and delivery.
Creation, configuration and admission each have a 60-second deadline. A matching inbox admission event can
confirm a send before HTTP completes; history records once, and late HTTP results cannot restore a newer draft.
Existing-session sends retain their captured target across navigation; a departed draft cannot promote a late
creation. For a prompt starting from idle, Stop during configuration cancels the submission and restores
the draft unless newer edits exist. During a managed write, Stop retains the submission ID through
admission. The service withdraws that item or interrupts an execution owned exclusively by it.
Shared execution, an inactive target and uncertain replies surface a warning. There is no automatic
resubmission or session-wide fallback. Standalone clients retain the general session interrupt
with `resume: true` and a 60-second bound.

If a send fails and restores your prompt, pressing **Send** again with the same content, model and delivery
reuses the original message ID. This also works after reloading the restored draft. The local
`composer/retry.ts` binds that ID to the backend, session and outgoing request, including attachment bytes
and mention ranges. An optional record in the tab draft keeps the fingerprint and original model selection.
When the timeline or inbox already confirms acceptance, Send clears the restored draft and records history
locally. Otherwise opencode2 reconciles the repeated ID, and the inbox refresh establishes queue status.

`providers/models/selection-machine.ts` follows the main app's selection boundary while keeping 7777's scoped
keys and persisted shape. Persistence is an output effect. Model acknowledgement expires after ten seconds,
retaining the local choice. Old acknowledgements and cancellations cannot retire newer choices or commits.
Optional agent-catalog timeouts leave the model catalog available and permit a later refresh.

`session/requests/{reply-machine,list-machine}.ts` deliberately shares compact permission/question lifecycle
rules rather than importing the main app's dock controllers. Permission replies have 15-second deadlines;
question replies and dismissal have 30 seconds. Directory reads cannot clear reply ownership, overwrite newer
SSE-created forms, or resurrect settled IDs. These ledgers belong to one runtime activation. Existing widgets,
answer editing, child-session routing, notifications and the separate web-search protocol stay local.

PLM's `session/files` modules render the file browser using the shared UI tree styles. The local virtualized
tree and its grouped search results use the same Pierre Complete icon set as the main OpenCode file browser,
with the shared chevron for folders. The compact file model uses
`file-model.ts` because it receives the active workspace directly instead of rendering a context provider. The compact app intentionally
places the tree left of both the conversation and composer. File tab transitions follow
`shell/state/session-tabs.ts`, with local preview, open, close, and move operations. The local `tab.tsx` uses the
main app's `SortableTab` boundary and the same declared `@dnd-kit` dependencies. The tab strip, selection,
drag orchestration, and strip styles now belong to `session-side-panel.tsx` and its stylesheet, matching the
main app's boundary. `file-tabs.tsx` owns the selected file's loading and preview, using `@opencode/session-ui/file`
for text rendering. MP3 previews use native audio controls for playback, seeking, and volume. Recordings
use the existing file-read API and a local blob URL, without the image/PDF size limit; switching files
stops playback and releases the URL. The left tree and conversation tab retain their compact layout.
`file-tab-scroll.ts` keeps the selected tab visible on selection and resize, and maps vertical wheel input to
horizontal scrolling when the strip can scroll. It leaves page scrolling and browser zoom available at the edges.
Open tabs, their order, and the selected file or **Conversation** survive reloads. Switching server or workspace
restores that scope's tabs; sessions in the same workspace share them. The desktop tab's configured session storage
key isolates its file layout from other agent tabs. Temporary-preview status is preserved while switching scopes
in memory, but restored tabs become retained after a reload, matching the main app. Only file paths and selection
are stored, and only the selected file is fetched. Malformed saved entries are ignored; storage failures leave
tabs usable in memory. Closing the last tab clears that scope's saved layout.
`SHOW_FILE_TREE_PANEL` in `src/constants/session.ts` controls the entire feature and defaults
to `true`; set it to `false` to restore the full-width conversation. The tree follows the active workspace directory,
including the draft's default `<server-root>/agent-plm-meeting` folder before the first message and restored sessions'
`location.directory`. Browsing, searching, and previewing files in a draft does not create a persisted session.

Drag a file tab left or right to reorder it, or focus it and press **Alt+Shift+Left** or **Alt+Shift+Right**.
Keyboard moves retain focus for repeated moves. The conversation tab stays first; moving files preserves the
selected file and temporary preview. **Escape** cancels a drag. Drops are ignored if the workspace or open tabs
changed during the drag. Closing, keeping open, and replacing a preview work in the new order.

The PLM meeting tree uses the main app's rounded raised panel and shared resize handle on its right edge.
Its width is saved in the compact preference storage under a PLM-specific key instead of the main app's layout
provider. Desktop widths range from 240 to 480 pixels, with smaller limits in narrow windows; the handle also
supports arrow keys and Home/End.

Expand folders, find files, refresh the tree, or drag files/folders into the prompt. Click a file to open an italic
preview tab; another file click replaces that preview. Double-click a file or its tab, or choose **Keep open**, to
retain it while browsing. The **Conversation** tab and **Back to conversation** keep open files available. Close a
file with its close button, a middle click, or **Delete** while its tab is focused. Closing the selected file opens
its left neighbor (or the right neighbor when it was first); closing the last file returns to the conversation.
Use **Left/Right Arrow**, **Home**, and **End** in the tab strip to switch tabs.

**Add to prompt** also inserts a file reference. File references survive draft reloads, history, undo, and submission.
Right-click a file or use its menu to copy its absolute path. Desktop hosts with local-server access also offer
opening files in the default app, revealing them in the file manager, and installed editor choices through the
same desktop RPC methods as the main app. Browsers retain preview and copy-path actions.

The compact preview supports source text, images, and PDFs. Text over 1 MiB and media over 25 MiB show a
placeholder; adding these files to the prompt or opening them externally remains available. Folder data is loaded
on expansion. Only the active file preview is fetched and rendered; switching back to a file reads its latest
contents. Pending reads are aborted and media URLs are released when leaving a preview. The existing session event stream delivers `filesystem.changed` updates to the active workspace's
loaded folders, search results, and open preview. Watcher invalidation follows the main app's file-model boundary,
with workspace filtering and a queued refresh for changes that arrive during a folder read. The local tree machine owns
expansion, cached entries and subtree removal. The store cancels reads and settles queued refreshes when a workspace
changes or a listed folder disappears or becomes a file.
Search requests rerun on watcher updates, but results can lag until the server refreshes its cached search index.

## Recent Sessions

Open **Recent sessions** in the header to browse other sessions in the active directory, grouped by local calendar
day and sorted by most recent activity. The list starts with 12 sessions; **Load more** fetches the next batch of 12
until the history is exhausted. Type a title to search the full server history in this directory, or paste a full
session ID or `@session:ses_…` reference to find it directly. Search results also support **Load more** across the directory’s history. **Arrow Up** and **Arrow Down** select a result, **Enter** opens it, and **Escape** closes the popover.
If a page takes longer than 30 seconds, choose **Retry** to load it again. Your search, previously loaded rows,
and highlighted session stay in place. Clearing the search or reopening the popover starts again with the first batch.

Choose **Import session** in **Recent sessions** to restore an exported JSON transcript into the active directory.
Importing keeps your current conversation, unsent draft and session search open. Search by title or ID to open the
imported session. The server preserves the session ID, so importing an existing ID reports a conflict. For a child
session, import its parent first.

Use the **…** menu in the header for the current root session. Each recent-session row also has a **…** menu
and supports right-click. Choose **Rename session** to edit its title, **Regenerate title** to ask the server for
a title based on the conversation, **Export session** to download its JSON, or **Delete session** to open a
confirmation naming the session. Cancel returns focus to the opener.
Choose **Copy** for the session ID, project ID, or title. **Title** appears when the session has a nonempty
title other than a generated timestamp fallback. Copying from a recent row returns focus to **Recent sessions**.
Editing another session keeps the current conversation and composer draft. Deleting the active session opens
a neighboring root session from the loaded directory history, or a fresh draft when none is available.

## Session references

Type **@** in a draft to see up to five recent conversations in the current directory. Type the start of
one or more consecutive title words to narrow the list, or enter `@ses_…` or `@session:ses_…` with the full ID.
Suggestions exclude the current session, subagents and archived sessions. Select a title with **Tab** or
**Enter**. Sending uses the session ID so conversations with the same title stay distinct.

Right-click a session mention in a draft, prompt or answer to copy its ID. You can also open an available
conversation or copy its title if it has one.
You can also select a named reference in a message to read the latest nine dialogs. Follow another reference
inside the viewer and press **Escape** to return. Your active conversation and draft stay in place.
Unavailable sessions and sessions in other directories display their original IDs in messages.

## Subagent transcripts

Expand the agent group in a conversation and select a subagent task, or select its completion notice.
The dialog shows the child’s latest nine dialogs and updates as the agent works. You can open another
subagent from inside the dialog. Press **Escape** or choose **Close** to return to the row you opened.
Your parent draft stays in place.

## Fork from here

In a root session, open a delivered user message’s **More actions** menu and choose **Fork from here**.
You can also type `/fork` or select it in the composer’s **Commands** menu to search the latest nine dialogs.
The picker lists delivered user messages newest first and shows filenames for attachment-only messages.
Escape returns to the composer. Opening the picker from **Commands** keeps your unsent draft.
If the directory defines a server command named `fork`, the composer runs that command with its arguments.
The new session contains the history before that message, including earlier turns outside the nine-dialog window.
Its composer opens with the selected message’s display text, supported mentions and attachments ready to edit.
An unsent draft triggers a replacement confirmation before creation. If the draft changes during creation,
Cancel keeps those edits in the source session. The created fork is available in **Recent sessions**.

## Undo and Redo

From a root session, type `/undo` or `/redo` or choose the action from **Add → Commands**.
The commands follow the header's availability rules. A menu action with an existing draft asks before
replacing it. The same confirmation protects attachments, quotes, and file comments with an inline command.
Cancel keeps the draft. A failed history request leaves the draft available for retry.
After Undo or Redo the composer regains focus unless you moved to another control.

Use **Undo** in the header to rewind the latest user turn and restore its prompt and attachments to the composer.
File, agent, skill and session mentions stay structured through editing, reload and resubmission. A restored
session mention may show its original ID token when the prompt has no saved title. Historical
file mentions retain their server URI, including any line range. If visible prompt text shifts a mention's offsets,
restoration searches for that mention in order; context absent from the visible text stays out of the draft.
Use **Redo** to restore one undone turn; redoing the final turn clears the revert boundary and composer. The existing
**Revert message** action uses the same controller, so a message-level revert can also be stepped forward with Redo.

These actions operate on the loaded history and are available when the session is idle, messages have finished
loading, and no follow-ups or requests are pending. Send or remove pending follow-ups before rewinding. Undo and
reopening a reverted session load older messages as needed to fill the latest nine visible dialogs. Failed requests
preserve the current draft and boundary; responses from a previous session activation cannot overwrite the current
session or its draft.

## Composer History and Follow-ups

Type **/** at the start of a prompt to search the active directory’s server commands. Type **@** to find skills,
[session references](#session-references) and eligible agents. Hidden agents and agents restricted to primary
mode are excluded.
Type a filename or path after **@** to also search files and directories in the active session directory (up to 50
results). File search cancels superseded requests and hides stale file results while the next query loads. Selected
files stay attached through edits, reloads, and prompt recall, retaining their original absolute server URI when
switching sessions. Sending includes their mention ranges and lets the server resolve the file or directory.
Use **Arrow Up/Down** to choose a result, **Tab** or **Enter** to insert it, and **Escape** to dismiss the menu.
The **+** menu also offers Commands and Context. Selected skills and agents stay attached when editing, reloading,
or recalling an accepted prompt. Sending a recognized `/command` invokes the server command with the remaining text
as arguments; unrecognized command text is sent as an ordinary prompt.

Use **/new** in a root session to open a fresh draft. The server creates the session on first send.
Like **/undo** and **/redo**, **/new** asks before replacing unsent content.
Use **/model** to open the composer's model picker when enabled. Choose it from **Add → Commands** to
keep your draft text. Escape returns to the composer. The same model visibility and management settings apply.
These four local commands take no arguments. If the directory defines a command with the same name,
the server command takes precedence and accepts its usual arguments.

Use **/export** to download the current session as a `.json` file. Select the suggestion, or type `/export` and
press **Send**. The export includes the full saved transcript, including messages outside the visible nine-dialog
window, in `{ "info": ..., "messages": [...] }` format. It does not send a message to the model or include unsent
drafts and queued prompts. The command takes no arguments; extra text is kept in the composer for correction.
You can also choose **/export** from **Add → Commands** while keeping an existing draft.

Use **/compact** to ask the server to summarize the session for future model calls. It uses the session’s
current server model and leaves your draft’s model and variant unchanged. Choose **Add → Commands** to keep
your draft text, or type `/compact` on its own. Both paths keep attachments and cards and skip prompt history.
If the directory defines a server command named `compact`, that command takes precedence and accepts arguments.

Local compaction requires a ready root session with a delivered prompt in the visible window. It can run
during a turn. Finish any queue edit or blocking request first. While Undo is staged, compaction is unavailable
because the server would finalize the Undo and prevent Redo. A queued or running compaction blocks duplicates.

With the message editor focused and its text empty, press **Arrow Up** to recall the latest accepted prompt.
At the start or end of a recalled prompt, **Arrow Up** and **Arrow Down** move through history; moving past the newest
entry restores the draft you had before recall, including attachments. Text selections, Shift+Arrow keys, and IME
composition keep their normal editing behavior outside the history shortcut.

Choose **Add → Prompt history** from a draft, or press **Shift+Up** with a collapsed caret in an empty editor.
Search accepted prompts by their text or an attachment filename. Use **Up/Down** to highlight a result and
**Enter**, **Tab**, or a click to load it for editing. To keep your current draft, dismiss with **Escape**,
**Ctrl+G**, or a click outside the picker.

History is shared across sessions in this browser and survives reloads. Only prompts accepted by the server are
recorded. The latest 100 entries share a one-million-character JSON budget (about 2 MB of localStorage); entries that
do not fit, including oversized inline attachments, are skipped. If storage is unavailable, history remains usable
in memory. You can edit a recalled prompt without changing the saved entry. Recall preserves inline attachments
and file, skill, agent and session mentions.

Use the header's **Follow-up behavior** menu to choose **Steer** (the default) or **Queue** while a turn is running.
**Enter** uses that preference and **Cmd+Enter** on macOS, or **Ctrl+Enter** elsewhere, uses the opposite delivery.
When the session is idle, either shortcut sends immediately. The preference is saved in this browser; the composer
also shows the alternate action while a follow-up is ready to send.

A steered follow-up waiting behind a running turn shows **Pending** in the transcript. Open its **More actions**
menu to **Move to queue** or **Delete** it. Delete withdraws the follow-up and keeps your current draft.
From the queue, **Steer** (or **Send** when idle) returns the same prompt to the transcript. Once the server
delivers it, the message offers its usual history actions.

Each queued prompt's attachment count includes its payload files, saved file references, quotes, notes, and compact
review cards. File comments from clients that attach the context file count through that file. Older prompts keep
their saved preview text.

Use **Undo** on a queued prompt to move it back into the composer. It appends after any current draft text and
preserves attachments and file, agent, skill and session mentions. The prompt leaves the queue only after the server
confirms cancellation. Failed requests leave both the queue and draft intact. Undo restores compact cards alongside
the editable prompt. For other formats it uses the full prompt text, including notes hidden by a shorter queue
preview, and restores file mentions from their queued bytes. Undo leaves prompts with unmentioned context or
invalid mention ranges queued and shows an explanation.

Click a queued prompt's text to edit it, or press **Cmd+Up** on macOS or **Ctrl+Up** elsewhere to edit the first
queued prompt. Press **Enter** to save the edit in the same queue position, or **Cmd+Enter** or **Ctrl+Enter** to
steer it. **Escape** restores the previous draft. Confirming a blank edit leaves the original queued. Malformed
prompt context and a staged revert can block editing.

To reorder queued prompts, drag a row's handle. With the handle focused, press **Space** or **Enter** to pick
up the prompt, **Up** or **Down** to move it, then **Space** or **Enter** to drop it. **Escape** cancels the move.
Finish or cancel an open queue edit before reordering. Reordering is available for two or more queued prompts
when the queue contains only user prompts and there is no staged revert. If another client or the running agent
changes the queue during a move, check the refreshed order before trying again.

## Agent Welcome Content

The fallback local agent, welcome markdown, and suggested questions shown after clicking **New session** live in
`src/new-session/agent-default-config.json`. A desktop tab can override all three values during initialization. Suggested
questions append to the draft and focus the composer, preserving mentions, attachments and notes. The welcome markdown is presentation-only and is never included in the
prompt sent to the server. The 7777-only UI for this template feature lives in
`src/session/agent-welcome-compact.tsx`.

## Model Selector Defaults

See [Model Selector Defaults](docs/model-defaults.md) for selector behavior, source configuration fields,
and the localStorage-to-source update workflow.
