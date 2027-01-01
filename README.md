# Nexus UI

7777 uses a same-origin `/api/7777` bridge. Nexus stores conversations and authorizes each message as its Human author. OpenCode’s managed service pairs separately as the answering agent and executes tools in the selected project directory.

## Pair OpenCode

Use a build of the service and SigmaAgents desktop extension that includes the native runtime. Local, dev and `eric_dev` builds enable it by default, including release packages built from `eric_dev`. For other release builds, enable `experimental.nexus_runtime` in the service user configuration and restart the managed service.

1. Open **SigmaAgents settings → OpenCode Nexus runtime**. Enter the Nexus origin, a Nexus text model, an absolute project directory and your Human member token from Nexus personal token settings.
2. Supply an existing Nexus workspace ID, or leave it blank to create a private workspace. Select **Pair OpenCode**, open the verification link and approve the agent on Nexus.
3. Select **Refresh connection**. Once the state is **ready**, open the Nexus tab and start a chat. The service restores the registration after a restart. File tools are scoped to that project. Approved shell commands run with the permissions of the OpenCode service account. The desktop encrypts the Human token separately and binds it to the chosen Nexus origin.

You can also pair from the CLI. Use the verification URL and code printed by the pair command. A desktop using an already-paired service can save its Human member token in the same settings section.

```sh
opencode nexus pair --url https://nexus.example.com --model PROVIDER/MODEL --directory /absolute/path/to/project
opencode nexus status
opencode nexus runners
opencode nexus schedules
opencode nexus memory
opencode nexus mcp
opencode nexus disconnect
```

For Human platform sign-in, use `opencode nexus login`, open the printed browser URL, then run `opencode nexus account`. Use `opencode nexus logout` to revoke that session. The service completes PKCE on a temporary loopback callback. Browser and device-code sign-in are also available under **Settings & account**.

Platform sign-in grants access to account settings. Chat separately requires a Human member token for the paired Nexus origin. Save it in the desktop host or set `NEXUS_MEMBER_TOKEN` on the standalone server. The bridge can also use a Human member credential supplied by the managed service. Tokens stay in the host. The renderer receives only the scoped bridge API.

## Native tools and integrations

The selected project supports file reads, edits, filename and content search, shell commands, attachment import and publication, public web reads and a conversation-owned interactive terminal. File writes and edits retain checkpoints across service restarts. Shell reviews use OpenCode Git snapshots where the selected project supports them. **Restore files to checkpoint** restores the project to the retained checkpoint, which can cover several tasks in the same run.

Code Mode runs confined JavaScript with the tools declared for the input. Child tool calls go through Nexus and use the same runner binding and approval policy.

The web reader converts HTML to Markdown. Binary responses and full text that exceeds the inline limit are available as downloadable files on the answer.

Set optional adapters in the environment of the managed service and restart it after changing the configuration.

| Feature      | Configuration                                                                                                                                                                                                                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local MCP    | Set `OPENCODE_NEXUS_MCP` to comma-separated names from `mcp.servers` in the paired project’s OpenCode configuration.                                                                                                                                                                                        |
| Nexus MCP    | Set `OPENCODE_NEXUS_MCP_IMPORTS` to a JSON array of imports containing `connection_public_id`, `tool_name`, and the callable `name`.                                                                                                                                                                        |
| Browser      | Set `OPENCODE_NEXUS_CHROMIUM` to the Chromium executable. The browser tools open an isolated profile per conversation.                                                                                                                                                                                      |
| ACP delegate | Set `OPENCODE_NEXUS_ACP_AGENTS` to a JSON map such as `{"reviewer":["acp-agent","--stdio"]}`. A child request for one-time permission is relayed to Nexus.                                                                                                                                                  |
| ACP editor   | Configure the editor to run `opencode nexus acp` with the paired `NEXUS_URL` and its Human `NEXUS_MEMBER_TOKEN`. Use the paired project as the editor directory.                                                                                                                                            |
| Telegram     | Set `OPENCODE_NEXUS_TELEGRAM_TOKEN` and comma-separated private chat IDs in `OPENCODE_NEXUS_TELEGRAM_CHATS`. Each allowed private chat has a durable conversation and can send text, photos, documents, audio or voice attachments up to 16 MiB. Use `/approve`, `/deny`, `/answer` or `/stop` when needed. |
| Extensions   | Set `OPENCODE_NEXUS_EXTENSIONS` to a JSON array of absolute paths to installed JavaScript modules. Each default export implements `NexusExtension` from `@opencode/nexus-runtime`. The registration receives the project directory and service shutdown signal.                                             |

Manage a conversation's schedules or workspace memory using a command object. For operations that require a workspace manager, set `NEXUS_URL` and `NEXUS_MEMBER_TOKEN` to use that Human's permissions. For example, `opencode nexus manage --json '{"action":"memory.create","name":"Team notes"}'` creates a collection. Schedule commands take the owning conversation ID. Creating a schedule takes a stable request key, prompt and once, interval or daily rule. Document updates use the ID and version from the preceding read.

## Standalone browser development

Run `bun install` from the monorepo root. The bridge and service share the packaged Nexus SDK from
`packages/nexus-runtime/vendor`. Vite needs the Nexus origin and an authenticated OpenCode service.
Choose the service that owns your paired agent.

**Desktop on macOS or Windows** — Leave Desktop running and signed in. Add the following to this
package’s ignored `.env.local`, replacing `<desktop-profile>` with the absolute path to the active profile.

```dotenv
NEXUS_URL=http://localhost:3000
OPENCODE_SERVICE_FILE="<desktop-profile>/managed/config/opencode/service-eric_dev.json"
VITE_OPENCODE_7777_ACTIVATE_IN_ELECTRON_ONLY=false
```

The profile is under `~/Library/Application Support/ai.opencode.desktop` on macOS or
`%APPDATA%\ai.opencode.desktop` on Windows. If that folder contains `accounts`, append `accounts/active`.
Use the expanded absolute path. Vite reads the port and client API password from `managed/config/`
and connects over loopback. Leave the password in Desktop’s config. The registration under
`managed/state/` contains no password.

**Source CLI** — Run `bun run dev service start` from `<repo-root>/packages/cli`. In the example above,
set `OPENCODE_SERVICE_FILE` to `<state-home>/opencode/service-local.json` using the absolute XDG state
directory (normally `$HOME/.local/state`). Omitting the variable selects `service.json`.

### Sign in and enable chat

1. Set `NEXUS_URL` to your paired Nexus origin. Run `bun run dev` in this package and open
   [the local chat](http://localhost:4779/).
2. In **Settings & account**, pair the agent if needed, sign in and select **Refresh connection**.
   **Ready** confirms agent pairing. Browser sign-in grants access to account settings.
3. If chat requests a Human member token, open **Settings → Tokens** on the Nexus server
   ([local token settings](http://localhost:3000/settings/tokens)). Choose **New token → Member**,
   complete verification and copy the secret when it appears. Nexus shows it only once.
4. Set `NEXUS_MEMBER_TOKEN` in `.env.local` or export it in the shell that starts Vite. If you added
   the export to `~/.profile`, load it with `. ~/.profile` in that shell and restart Vite. Select
   **Refresh connection**. Keep credentials out of `VITE_*` variables and Git.

For a production preview, use `bun run build` and `bun run serve`.

The UI and managed service must use a matching API revision. A ready connection from an older
service does not provide newer management commands; use a matching development build when testing changes.

## Conversation behavior

- Workspace, conversation, Bot, plugin and management links are kept in the URL fragment. Reload, Back and Forward restore that view; the embedding host's path and query stay intact. The current workspace is remembered in this browser. A new workspace opens immediately without changing the service default. Leaving the page closes its streams; returning from the back/forward cache reconnects the same conversation.
- **Recent sessions** searches and pages through active or archived root conversations in the current workspace. The header and recent rows have an options menu for renaming, exporting, archiving, restoring and deleting a conversation. Its **Copy** submenu offers the conversation ID, saved title when available, and workspace ID. Delete requires confirmation. Archived and channel-owned chats cannot receive new messages here.
- Human read-only access disables sending, conversation edits and execution controls. Losing access closes the live stream and disables further writes while retaining the unsent draft. Restoring an archived conversation remains available to a Human with full access.
- The new-chat draft and each conversation’s draft, send choices and uncertain submission receipt are stored separately under the Nexus origin, Human, workspace and answering agent. Switching chats or reloading never resubmits a message. A deliberate retry uses the original input and mutation keys.
- Type **@** to see up to five recent conversations in the workspace. Narrow the list with consecutive title word prefixes, `@<uuid>` or `@session:<uuid>`. **Tab** or **Enter** inserts the selected title. Right-click a mention to copy its ID, copy an available title or open a read-only transcript. **Escape** returns to the draft.
- New chats leave their title to the runtime's existing automatic-title policy. The selected conversation rereads authoritative HTTP state every three seconds, alongside realtime updates, so idle title, access and execution changes recover without a stream event. Leaving the conversation or losing access stops those reads.
- **Run settings** selects a runner for a new chat, the configured answering model or an explicit model, and a permission policy. During a reply, Enter steers by default; choose **Queue after reply** for separate work. Ctrl/Cmd+Enter sends an immediate steer, or promotes the latest waiting steer when the editor is empty. The pending label follows the delivery mode Nexus accepted.
  For the Main Agent, opening **Run settings** refreshes the permission choices from the Agent configuration saved in Nexus.
- Drag a handle above the composer to reorder waiting inputs. With a handle focused, press **Space** or **Enter** to pick it up, **Up** or **Down** to move, then **Space** or **Enter** to drop. **Escape** cancels. Finish editing a queued message before moving it.
- Click a queued message or its **Edit** button, or press **Ctrl/Cmd+Up** in the composer to edit the first eligible message. **Enter** saves it in the same queue position. **Escape** or a blank edit restores the prior draft. Nexus permits immediate promotion only for an input already waiting as a steer.
- The timeline initially shows the latest **nine** user dialogs. **Load earlier messages** expands that window; a refresh preserves the loaded pages. Streamed text and reasoning follow their answer variant. A background receipt or context summary is a disclosure, not another user dialog. Reconnecting reads the durable history and pending work again.
- **Activity** shows in-progress runs, steps waiting for attention, child conversations and communication links. Pause or resume a run, retry or abandon a failed step, or stop a branch. **Stop all work** uses the conversation cancellation command, including background work after the visible reply ends. Expand **Tools and activity** under an answer for recorded rounds, task output, captures and sealed model requests.
- The decision dock accepts typed answers or one-time approvals. For a held native `web_fetch` call, a Human with verified write access can also allow that site until the OpenCode service restarts. The service derives the site rule from the held call.
- The **context ring** shows the latest reported context occupancy. Open it to see the actual model, cumulative usage and **Activity**. When some requests have no price, the recorded cost appears as a **known subtotal**.
- In the context dialog, **System prompt** shows recorded system instructions from the latest loaded reply’s first model request, and **Raw messages** opens individual Nexus turn records from the loaded history.
- Files belong to a particular answer variant or task. Download published files, preview Markdown and images, or open a recorded Git patch and add a line comment to the current draft. Explicit file paths in an answer are resolved on its conversation runner within the bound output directory; a bare filename in prose does not create a file card.
- **Memory bindings** shows resolved sources and edits the sources for future replies. Automatic restores the default selection; Disabled selects no memory; Custom chooses up to sixteen named scope or collection bindings with read or read/write access and optional conversation or speaker subjects. Collections page without losing the draft. The server retains authority over access, and channel-owned, archived and read-only conversations keep a read-only view.
- **Code mode** and **Subagent** in **Run settings** control the tools available to future replies in that chat. A new draft rereads the runtime’s defaults and Code Mode availability; an existing chat saves a switch immediately. Changes leave running replies and prepared retries alone. The runner uses OpenCode Code Mode’s supported JavaScript subset and native results. Nexus owns child tool calls and their approvals; old Rho JavaScript bindings require new work after upgrading.
- After verifying Human write access, the bridge asks the selected runtime for its tool list and executor contexts, then seals them into the send ticket. An empty list means no tools; omitted contexts stay inherited. If the runtime cannot prepare a policy, no new input is sent.
- Browser file uploads and queue undo remain outside this integration. The source-controlled `manageModels` policy and the embedding host’s document-title control through `SET_DOCUMENT_TITLE` remain in place.

Scheduled jobs show their rule, next run, latest execution and paged execution history. Finished jobs and
read-only conversations retain history without mutation controls. The model selector preserves a saved model
as options arrive, and editing another field leaves its captured model controls alone.

An unconfirmed Nexus deployment upgrade retains its checked images, backup choice and request key in this tab's
session storage, scoped to the Nexus origin and Human. Reload and progress reads recover receipts without
submitting an upgrade. A deliberate retry sends the original payload and key. Confirmed receipts clear that
pending intent; a changed backup choice requires a new check.

The [Rho WebUI review](docs/rho-webui-parity.md) maps the reference behaviors, regression coverage and live checks.

## Code Layout Parity Review

`src/session/timeline/message-timeline.tsx` supplies the Nexus provider catalog and session status.
`src/nexus/transcript.tsx` groups messages by turn so `turn-timeline.tsx` can render each group alongside
its own output files and review actions. Jump and Fork share prompt preparation in the message picker.
`src/session/requests/session-permission-dock.tsx` displays the reviewed Nexus tool input and offers a
site grant only when the decision includes one. The parent decision owns keyboard handling and submission.

The browser and Electron use the Nexus bridge and `src/entry.tsx`. Managed Rune documents
use `src/rune.ts` and the host's named OpenCode operations for 7777 and Cybros BI.
The host does not expose Nexus workspace or management routes. Keep those clients separate.

Run `bun run build:rune` to produce `dist-rune/` and `bun run test:rune` to check the managed
composer, requests and host transport. Both commands need Git, tar and the main commit pinned in
`scripts/build-rune.ts` in local history. Update that pin when rebasing onto a new main.
The script stages the matching OpenCode application in a temporary directory, applies this
checkout's Rune modules and shared attachment and request handling, then typechecks the result.
No sibling 7777 checkout is required.

Use **Find in conversation** or press Cmd+F or Ctrl+F while the header or transcript has focus.
Each nested transcript searches its own rendered prompts and replies. Enter and Shift+Enter move between
matches. Escape closes search. Context usage counts loaded prompts and replies, excluding queued inputs.
Expand **Raw messages** to see a sticky timestamp for each Nexus turn.

Above the composer, the task list shows tool calls from the active Nexus run. Expand it to see parallel
work and completed calls. It disappears when no tools are running or waiting. Nexus supplies execution
statuses through the existing conversation snapshot and has no OpenCode experimental todo setting.

Welcome suggestions append to the current draft and return focus to the composer. Existing text, mentions,
and draft cards are preserved. Clicking the same suggestion again leaves it at the end of the draft.

With `manageModels` enabled, **Run settings → Connect provider** opens the Nexus Providers panel in
`src/management/providers.tsx`. Its connection form in `src/providers/connect/form.tsx` uses the Nexus
platform SDK through the bridge. Nexus stores credentials per provider on the account and supports API keys
and Codex device authorization. After a change, the panel reloads the Human's available, visible chat models.
Use **Refresh models** if publication is delayed. Choosing a model returns to the current conversation or
new-chat draft with its text and runner selection preserved. Escape and Back also return focus to the composer
when the Providers panel was opened from Run settings.
Run settings and the Providers panel share `src/providers/provider-icon.tsx`, which maps Nexus catalog IDs
to the public UI artwork, including `OpenCodeLogo`, and displays the custom-provider icon for unrecognized IDs.
Providers uses the shared model search matcher for provider IDs and names. Run settings keeps the native model
selector. The context viewer serializes Nexus turn records by public ID because the shared raw message helper
expects OpenCode session messages.
Run settings uses the Nexus member SDK's available model references. While open, it refreshes an empty
model list so newly available models appear without closing the picker. `src/providers/catalog/providers.ts`
indexes the provider and model recorded on each turn for the shared timeline. Chats and read-only transcripts
show the same `provider/model` format as the picker, including historical routes that have been disabled or
removed. A turn recorded without a provider shows its model ID.

Queued-message editing uses a separate composer draft in `src/session/composer/queue-edit.ts`. The ordinary draft
retains its caret, mentions, quote and review cards, and prepared retry. Changing sessions discards the queue
editor without reading a detached client or restoring over the ordinary draft. The bridge updates the original Nexus input with
its reviewed lock version. A text-only update preserves the input's attachments, delivery mode and captured policy.
The sortable panel in `src/session/composer/queue-panel.tsx` uses all waiting person and agent inputs, including
steers and attachment-only messages. `queue-panel-machine.ts` computes drag destinations from the Nexus input
IDs captured at pickup. The panel and bridge reject a stale order before the bridge calls the SDK's `inputs.reorder`.
Nexus keeps each input's identity and excludes kernel-generated rows.

**Regenerate title** is available in the header and in Recent sessions for writable, active Nexus conversations.
`src/session/commands/regenerate-title-machine.ts` tracks attempts by Nexus connection scope and conversation.
With automatic titles disabled or set to follow the current model, a manual request uses
the conversation’s latest response model or the connection default. `server/regenerate-title.ts` runs the request
in a temporary side conversation with the source’s access settings. A concurrent manual rename takes precedence. Confirming deletion cancels a pending title request.

Nexus question forms in `src/nexus/decision.tsx` keep the SDK's string, number, integer, boolean and choice
fields. Collapse and expand the form using its header. Digits 1–9 select options in a focused choice field,
Ctrl/Cmd+Enter submits, and the platform Back shortcut focuses the previous field. In-memory drafts follow the
connection, conversation, run and task when switching chats or selecting another task in the open Inbox.
Number fields keep the original text until submission, including an unfinished exponent. An accepted answer or
a refreshed pending-task list clears a resolved draft. The Inbox keeps approval shortcuts inside the decision
card and reports when a one-time approval succeeded but its site grant could not be saved.
Quick replies stay with their conversation while the Inbox is open. A successful send clears only
the submitted draft, preserving any follow-up typed while the reply was in flight.
The Nexus SDK supplies pending asks and approvals through run decisions. The web-search
consent and provider-selection forms on `main` use a separate OpenCode API.

Nexus conversation references use public UUIDs. The controller uses `composer/state.ts` for the editable prompt.
Drafts and accepted history retain the label, UUID and character range. `composer/prompt.ts` sends
`@session:<uuid>` in the Nexus text body, including for queued edits. Reopening a queue item restores explicit
tokens as mentions and leaves bare UUIDs editable as text.

A bare UUID or `@session:<uuid>` in a prompt or answer can open a read-only transcript from the title button
beside that turn. The original message keeps its text for copying and quoting. Right-click the UUID or title
button, or press **Shift+F10** on the button, to use `session/session-reference-menu.tsx`. It shares the copy
helper in `session/copy.ts` with the header and Recent sessions. The composer and timeline share one lookup
and menu, with a separate pair in each viewer. A new-chat draft can inspect a reference before creating a chat.
`src/shell/routes/session-reference-lookup.ts` resolves titles through the workspace-scoped
bridge. Its lookup state keeps confirmed local renames, archives, and deletions that overtake an options read.
`src/shell/routes/session-transcript-model.ts` owns the read-only viewer and retires it when its parent selection ends.
The bridge checks workspace access and, for a subagent transcript, verifies the immediate parent.
Activity also opens linked peer transcripts.
The conversation and its read-only transcripts share the data and Markdown providers in
`src/shell/routes/session-ui-provider.tsx`. Each viewer uses its own Nexus controller, and each turn
resolves images against its recorded answer variant.

Chats and read-only transcripts refresh status through the conversation snapshot in `src/nexus/controller.ts`.
A new selection starts idle. If a later read fails, the controller keeps the last known status.
A Nexus `turn_status` event or a streamed turn supersedes a snapshot already in flight. The next snapshot
reads the active turn and, for an interactive chat, pending inputs and decisions. Access refusals still close the feed.

Jump and **Fork from message** share `src/session/commands/message-picker.tsx`. Jump searches previews, attachment
names and draft cards. Fork searches the prompts of completed Nexus turns in the same latest-nine window. In the
active conversation's options, selecting a prompt creates a child through the Nexus SDK using its turn and variant
IDs. The child includes the selected reply and the source conversation keeps its own unsent draft.

With focus in the header or transcript, press **Ctrl+Alt+G** to open Jump. Use **Ctrl+Alt+[** and
**Ctrl+Alt+]** to step through delivered prompts in the same window. On macOS use **Command+Option**
with the same keys. Stepping forward past the newest prompt resumes following. Scrolling manually
moves the starting point to the prompt near the top of the transcript. These shortcuts leave the
composer, nested scroll areas, dialogs and the embedding page in control of their keys.

The message pickers, Context usage, history review, transcript viewer, and rename and delete dialogs use
`src/shell/commands/scoped-dialog.ts` to dismiss their own layer when the owning selection expires.
Context usage and history review share `src/shell/commands/session-dialog-compact.tsx`. Closing either returns
focus to its header button. Adding a review comment returns focus to the draft that received it.
Confirmed session writes keep their captured Nexus target.

**Session history** uses `src/review/history-range.tsx` to select an inclusive range of visible, delivered
prompts. It displays each retained answer variant's recorded patches separately. Line comments carry the runner,
root, base, run, turn and variant back to the current draft. Nexus supplies recorded runner changes for this view.
Working-tree, branch and arbitrary-commit comparisons require a separate repository comparison API.

The Nexus renderer uses the compact Tailwind source exclusions from `main`. When this checkout builds
the two sibling renderers, it applies those exclusions to both entries.

`src/nexus/controller.ts` bounds JSON reads through the scoped Nexus bridge, including response decoding.
Conversation changes cancel pending snapshot, mode and history reads. A Nexus `turn_deleted` event cancels
outstanding snapshot and older-page reads. `src/nexus/session-history.ts` owns SDK turn pagination and applies the
latest-nine dialog limit to snapshots. Nexus hydrates pending inputs alongside the initial turn history and stops
paging once the window is full or the before-position cursor stops advancing. The workspace model catalog stays
available across conversation switches. Recorded changes in `src/nexus/output-files.tsx` have a 15-second inline
deadline and a 30-second deadline when opened manually. Closing or replacing the review cancels its read. Retry
reads the same answer variant.

`src/composer/editor/suggestion-popover.tsx` renders inline suggestions, command search, and the prompt-history
preview. Command search, prompt history, and Recent sessions use `src/shell/commands/picker-search-field.tsx`
to clear the query and return focus to the field. The Nexus model catalog uses the native selector in Run settings.

Select assistant text and choose **Quote in follow-up**, or press Tab and Enter to add the selection.
The action follows the selection back into view after scrolling. Escape dismisses it until the selection changes.
Choose **Edit quote comment** beside a draft quote to add or change a note. Save an empty note to keep
just the excerpt. Cancel or Escape discards unsaved changes. A click outside keeps a changed note open.
Switching conversations or editing a queued message closes the comment editor.
Queued Nexus inputs already contain the formatted quote and comment as text. Edit that text directly
in the queue editor.

In a recorded change, select a line or range and add a comment. Both actions add removable cards to the
conversation draft. Use **Edit file comment** to revise a note while keeping the selected range and review
source. File comments require nonempty text. Cards survive reload and can be sent alone or with a message.

Under `src/session/timeline/`, `quote-text.ts` reads selections from the projected Nexus answer,
`quote-machine.ts` tracks selection and dismissal, and `quote.tsx` handles browser events and focus.
`src/composer/quote-position.ts` places the action inside the visible transcript. `src/review/comment.ts` reads the selected
side of the recorded patch, including deleted lines. The Nexus controller formats cards into the text
used to prepare and submit a reply. Review comments include the runner, root, base, run, turn and variant.
Delivered and queued Nexus inputs show that text in the transcript.

The **Providers** panel in `src/management/providers.tsx` uses the shared disclosure for a provider's
model list. Nexus supplies model configuration and permissions. Pending decisions belong to a conversation's
runs. Nexus lifecycle events invalidate the conversation snapshot. An event during a pending read queues a
fresh snapshot, including approvals and questions. Deletion calls the conversation's SDK method. Child conversations open in their own scope.

Spawn task details, child completion notices and the child list in Activity open a read-only transcript.
The viewer in `src/shell/routes/session-transcript.tsx` reads the latest nine dialogs and follows the child's
Nexus stream. Escape returns to the originating control, including after viewing a nested child.
The parent conversation and its draft stay open. **Open** in Activity still navigates to the child conversation.

In **Recent sessions → Import session**, choose the JSON file saved by **Export session**.
The Nexus history-import endpoint restores ordered text, prompts, timestamps and visibility into a new
conversation in the selected workspace. Repeating the same file returns the original import receipt.
The file retains execution traces, alternate answers and attachment references for diagnosis.
Importing does not execute work. A conversation can contain up to 1,000 imported turns within the 1 MiB bridge request limit.

The Nexus Browser pane lives in `src/session/browser/pane.tsx`. SigmaAgents
mounts the native page in the Nexus tab and sends tab state through the narrow
`src/runtime/platform/browser-pane.ts` contract. Enable the Desktop backend
and save a dedicated OpenCode session ID under **Plugins → Browser → Settings**.
Keep the Nexus tab open to hold the browser attachment. The OpenCode chat tab
does not need to display that session. The Browser button opens the pane
manually, and a Nexus browser tool opening a tab reveals it automatically.

`src/nexus/navigation.ts` owns fragment navigation and page lifecycle for the embedded Nexus interface.
`src/nexus/memory-bindings.tsx` owns the conversation memory editor; `server/memory.ts` validates its scoped writes.
Management pages and their drafts are recreated when the authenticated workspace scope changes.
`server/activity.ts` retains structured task output for the local `src/nexus/activity.tsx` disclosure,
including Code Mode's false, zero and null selections alongside ordered printed output.
`src/context/indicator.tsx` adapts Nexus's latest reported context to the public `@opencode/gui-plugins` ring.
`src/context/tab.tsx` shows conversation creation time, last activity, current context, accumulated usage and the existing Nexus activity controls in one dialog.
`src/context/messages.tsx` follows the main branch’s context accordions with scoped Nexus reads for the system prompt and raw turns.
`src/session/header/session-options.tsx` shares the options menu between the header and recent rows.
`src/session/session-copy-menu.tsx` reads the selected Nexus conversation and its workspace scope for clipboard actions.
`src/session/commands/session-actions.tsx` owns the rename and delete dialogs and calls the scoped Nexus bridge.
`src/session/commands/export-session.tsx` owns downloads from the options menu, context dialog and `/export`.

Choose **Commands** in the composer or type a command on its own. **/model** opens the model selector
in **Run settings**. Escape returns focus to the composer. Running **/model**, **/compact** or **/export**
from the menu keeps the draft. **/new** opens the same draft as the header’s New session button.
Nexus creates a new conversation on first send. Commands skip prompt history. Unavailable commands and
extra arguments stay in the composer. Unknown commands and queued-message edits remain ordinary text.

**/undo** restores the latest completed prompt for editing in an idle, writable conversation. It creates a
Nexus fork at the preceding completed turn. For the first prompt it uses the new-session draft only when
that draft is empty. The original conversation and files stay intact. **/redo** returns to the source
conversation without resending. This return path lasts until you leave the conversation, reload, or new
work arrives. The fork remains in Recent sessions. Commands ask before replacing unsent content or cards.
Cancel or a failed fork keeps the draft. An exact prompt-history match restores mention labels and cards.
Otherwise the composer uses the delivered text and recognizes explicit session references.

**/compact** requires a writable conversation with a delivered prompt in the latest nine dialogs.
Finish any queue edit or blocking request first. The bridge calls the Nexus conversation SDK with no
model override. Nexus can create a summary turn or compact a queued round of an active reply.
The command waits for the accepted turn to finish before offering another compaction. If the response
is lost, the client checks the conversation again without automatically repeating the write.

New session and the desktop Browser toggle use the public `@opencode/ui/icon-button` in the header.
`src/session/commands/message-picker.tsx` uses the shared search list for delivered prompts in the latest-nine window.
`@opencode/session-ui/message-picker` builds newest-first previews for Jump and Fork. Jump matches prompt text,
attachments and card excerpts, while Fork matches the displayed prompt labels. `src/session/timeline/cursor.ts` locates and focuses the selected prompt.
`src/nexus/output-files.tsx` shows recorded file changes beneath completed answers using the shared session review.
The bridge reads the latest saved checkpoint diff for each original runner and project, including changes made through an interactive terminal. A retained local checkpoint can restore changes from several tasks even when the task that captured it produced no patch.
The **Conversation preferences → Timeline → Changed files** setting controls inline display. When it is off, **Review changes** opens the same recording on demand.
**Timeline → Wrap code blocks** sets the default for long lines and remembers it across reloads. Each overflowing block has its own wrap button.

Open **Conversation preferences → Timeline → Timeline detail** to choose **Everything**, **Detailed**,
**Compact**, **Quiet** or **Text only**. The selection applies to the current conversation and read-only
transcripts. **Advanced** controls which categories appear separately, in groups or hidden. It also sets
whether shell output, file edits and thinking start collapsed. Failed compactions remain visible in every preset.

Nexus shows live reasoning by default. The brain button in the header toggles it. Shell and edit calls
start collapsed. Open **Tools and activity** under an answer to see its rounds and calls. Nexus loads them
on demand, so choosing a preset alone never fetches the calls. The **Commentary** control applies to
intermediate model rounds. The answer stays visible.

After you choose a preset, the header button and both expansion switches update the active configuration.
The browser stores it separately under `opencode.7777.timelineDetail`. **Restore original settings** brings
back your previous reasoning and tool preferences. Changed files and code wrapping remain independent.

The Nexus disclosure adapter uses the public `@opencode/ui/collapsible` for activity and on-demand reviews.
Opening mounts the scoped detail read. Closing releases it, and reopening fetches the current record.
`src/nexus/transcript.tsx` passes completed answers’ local Markdown image references to the scoped Nexus file bridge. The bridge verifies the reference against the displayed variant and reads from the conversation’s bound runner.
The Nexus bridge in `server/export.ts` converts the retained conversation's diagnostic stream into a JSON array,
including records beyond the nine-dialog view. Human members with read access can export the conversation.

7777 owns the Nexus integration. Its compact header menus, result disclosures and decision dock provide the compact desktop interface.
The retained compact question widget follows the main app’s `session/requests/question-machine.ts` boundary.
Its local machine preserves selection order and tracks custom text separately from checked options, deduplicating matching values in the reply.

The compact composer uses `@opencode/ui/motion/presence` for drag-and-drop feedback and alternate delivery controls.
The shared lifecycle retains outgoing values, observes reduced motion, and bounds CSS exits. Reappearance,
element replacement, identity changes, and disposal retire the previous exit.

The retained attachment menu uses the compact-only `shell/commands/menu-dismiss{,-machine}.ts` adapter to bound
close-before-action work at 600 ms while preserving the two-frame focus-settlement delay after detachment.
Each gesture captures its original element and opening attempt, so reopening, draft/session replacement and
disposal cancel stale callbacks. Browser-enabled test helpers live in `src/test/browser.ts`, independently of
the removed OpenCode runtime. Existing public UI controls and styles remain reusable without parent-package edits.

| Boundary                                                     | Responsibility                                                                                                                                                                                                                                |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/`                                                    | Loopback middleware; Human/workspace and channel ownership checks; scoped chat writes, conversation mode reads and updates, policy-bound send tickets, realtime subscriptions, execution inspection, and variant-bound artifacts and reviews. |
| `src/nexus/`                                                 | Browser transport, per-conversation drafts, turn projection, delivery and mode controls, typed decisions, usage, activity and output views. These adapters consume Nexus data rather than the main app’s OpenCode runtime.                    |
| `src/session/`, `src/home/sessions/`, `src/composer/editor/` | Compact header, expandable timeline, paged recent picker and composer. Shared timeline, Markdown, file review, line comments, dialogs and controls come from public `@opencode/session-ui` and `@opencode/ui` exports.                        |


The Nexus connection notice stays in `session/screen.tsx`. Reconnect keeps a disabled connecting control visible
through the request and reports each manual attempt through the shared toast component, including repeated failures.

`runtime/i18n/language.tsx` owns `UiI18nBridge` and reuses the public UI template formatter and parameter type. The retained composer suggestions and recent-session picker use `MenuScroll` from `@opencode/ui`; their compact controllers retain sizing, keyboard selection and focus restoration.

Timeline scrolling follows the main app's `session/timeline/{interaction,machine}.ts` layout. The screen now uses the same
public `ScrollView` from `@opencode/ui/scroll-view` for its focusable viewport, keyboard navigation, nested-scroll
ownership, and draggable scrollbar. `createAutoScroll` from `@opencode/ui/hooks` still owns following streamed content,
pausing for reading or text selection, and overflow anchoring. The local adapter pauses on upward keyboard navigation
and uses the main app's arrival check so delayed scroll events cannot cancel that intent. Reaching the end or using
**Jump to latest** resumes following. On activation and explicit resume, the adapter keeps the timeline at the end
if layout briefly clamps the viewport before its scroll event arrives. Timeline input returns control to the reader.
The shared hook pins on viewport and content resize. While reading, the compact adapter updates **Jump to latest**
when content grows. The compact screen owns the viewport and resume control and initially renders nine dialogs, with explicit earlier-history expansion.

Composer DOM synchronization stays in `composer/editor/{dom,machine}.ts`. Matching text and mentions retain their
nodes during attachment-only updates, preserving the caret and native undo/redo; in-place store edits still render.
`composer/editor/interaction.ts` delegates suggestion selection to public `@opencode/ui/typeahead` while retaining
compact shortcuts, query resets and focus behavior. `component-tests/composer.spec.ts` covers these retained editor
contracts with local suggestion fixtures. Nexus supplies its own conversation suggestions and the local export
command. The OpenCode catalog loader is absent.

Composer mode and history recall now follow the main app's `composer/suggestions/machine.ts` and
`composer/editor/interaction.ts` boundaries. The persisted draft owns mode; machine commands request changes,
and the controller's `mode()` accessor supplies rendering, keyboard handling and history selection. One immutable
signal snapshot owns interactions. Its explicit idle/browsing history state replaces separate index and saved-draft
fields; pure transitions decide eligibility, entry changes and restoration. The driver retains DOM selection checks,
metadata capture/restoration, prompt cloning and caret placement. Saved drafts stay outside mutable Solid stores.

In the Nexus composer, open **Prompt history** beside **Run settings**, or press Shift+Up in an empty editor.
Type to filter saved prompts, preview a result, then press Enter to restore its text and quote or review cards.
Escape restores focus to the current draft. History is saved locally after Nexus accepts an input and is scoped
to the connected origin, member, workspace and agent. Plain Up and Down still recall entries at the draft boundaries.
Command and history suggestions expose their list and selected option to screen readers.
Draft-scope or session replacement retires recall. The scope accessor works independently of attachment configuration.
Delayed editor focus shares one cancellable frame across commands, history, model dismissal and attachments. New requests replace older frames; typing,
owner changes and disposal cancel them. Callbacks recheck the captured editor, session, draft scope and store;
attachment completion also retains its menu-teardown and dialog guards. Rendered contracts live in
`component-tests/composer.spec.ts`; transition and driver suites cover snapshot isolation and ignored stale frames.

Retained attachment preparation follows local `composer/attachments/{preparation-machine,preparation}.ts` boundaries.
The main app's upload lifecycle is the structural reference; 7777 deliberately keeps inline files and has no server
upload destination or global upload service. One machine owns each gesture's attempt, picker/preparation phase and
completion. The driver owns timers, cancellation and caller settlement. `PromptState.scope` is an ephemeral token
replaced on reset or restoration, so navigation (including returning to the same session), draft replacement and
disposal retire pending work without writing files or errors into another draft. Ordinary typing keeps its scope,
and completed files append to the latest draft and retain its current caret.

When attachments are enabled, the composer shows the public `Loader` and **Cancel pending files** during preparation.
Sending, including Enter and alternate delivery, waits for every active preparation; blocked send attempts are not
replayed automatically.
Typing, attachment removal, navigation and Stop stay available. Cancellation retains completed attachments. Each
batch processes files in order and stops on failure, without cancelling independent batches. A 60-second inactivity
deadline starts when files are selected (or a native clipboard read begins) and renews after each processed file.
Time spent choosing files is excluded. Timeout reports one localized error and permits a fresh attempt.

The package-local picker bridge reports selection before native reads and completion before token cleanup. It
releases each token once, including selections returned after retirement, and skips subsequent reads after
cancellation. Native reads that cannot be physically aborted settle locally; their late results are ignored.
The standalone renderer listens for the desktop port before loading `@opencode/desktop-bridge/desktop-renderer`. The isolated Nexus preload continues to supply its own API. FileReader work accepts cancellation;
hashing and other non-cancellable reads cannot publish retired results. Browser picker events retain their opening
scope, and focus return rechecks ownership after menu teardown and at the animation frame. New attachment labels
use the existing English fallback until translated. Machine/driver tests, the existing platform and editor suites,
and the composer browser fixture own these contracts.

The Nexus composer sends text and keeps file mentions and inline attachment controls disabled.

Mention search uses `composer/editor/mention-search-machine.ts` and `mention-search.ts` for independent
reads with a 150 ms debounce and a ten-second deadline. Closing the menu or replacing its owner cancels the read.
`composer/model.ts` pages through the same workspace-scoped root conversations as Recent sessions. Nexus full-text
search includes message bodies, so `composer/session-match.ts` matches title prefixes locally. The first word
drives paging. Later words filter the loaded titles. Only the open menu retains those pages. A full UUID
uses the conversation options endpoint, which can reject an outdated suggestion. The compact projection in
`composer/suggestions/catalog-compact.ts` ranks exact titles first and keeps activity order within each rank.

Recent-session loading follows `home/sessions/{index,queries,load-machine,search-machine}.ts`. The index retrieves Nexus conversation
pages. The search machine filters by title or ID and excludes duplicates and the active conversation. Each visible page has one 30-second deadline across any cursor reads
needed to find matches. The query driver handles cancellation and search debounce. Closing the picker or changing
its source or query invalidates late responses. The load machine keeps the query, visible rows and cursor for **Retry**.

The compact timeline uses `createDisplayTimelineMessages` from `@opencode/session-ui/timeline/projection`
to adapt assistant text for `SessionTimeline`.
It wraps bare HTTP(S) URLs inside full-width Chinese parentheses as Markdown autolinks. Solid tracks
visible messages and content parts by object identity, so a text delta updates its existing part and
keeps earlier charts mounted. A replacement message gets a fresh view even if it has the same ID.
If a snapshot changes a text part to reasoning in place, the timeline uses the raw reasoning text.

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

The OpenCode-backed renderer and desktop packaging instructions are available on the `main` and `plm-meeting` branches. The nested Git checkout owns changes to this package.

## Verification

From the package directory, run the following.

```sh
bun test
bun run typecheck
bun run build
bun run test:components
```

To exercise a paired packaged service against a Nexus development deployment, select `dev/mock-priced`, set the server-only environment variables above and run `bun scripts/native-smoke.ts path/to/test-fixture.txt` from this package. It creates test conversations, verifies the recorded Human and answering agent, reads the supplied fixture and restores a newly created test file through its answer review.

For a live check, send a short text prompt, watch the streamed reply, reload, then open a fresh draft and reopen the completed chat from Recent sessions. Browser network inspection should show chat requests and an event stream under `/api/7777`. The Nexus acceptance event identifies the Human author and the turn identifies the paired agent as the answerer.

## Conversation dock

Open the conversation dock from the header. Activity, usage, schedules and terminal inventory
are available from **Dock tools**. Open a task from a run or a terminal from a task or the
inventory to inspect that specific run and task. Schedules in the dock belong to the
current conversation. The dock opens alongside the transcript on wide screens and
covers it on narrow screens. Hiding the dock keeps its tabs open. Switching conversations
restores each conversation's own tab set and detaches views from the previous conversation.
Terminal controls retain the authority checks used by the Terminals settings panel.

## Administration

The conversation header’s workspace picker selects a workspace independently of the installation default. Click the adjacent conversation title to rename the current conversation.
The gear opens **Conversation preferences**, or **Settings & account** when unpaired. Choose a management
page in the sidebar or use the section menu on narrow screens. **Workspaces**
creates a private workspace or saves the default for future conversations. Existing
conversations and scheduled executions keep their original placement.

- **Bots** manages audience, Preset, home workspace, welcome message and current/history
  conversations. Personal current conversations accept input through the shared Bot
  admission owner. External Bots remain controlled by their owning ingress and keep
  their saved audience. New conversations require an available Home Workspace;
  unavailable saved Home Workspace selections remain visible in the editor.
- **Presets** preserves inherited versus explicitly empty model/tool selections, imports
  and exports Markdown or JSON, chooses defaults and publishes subagent roles.
- **Schedules** supports once, interval and daily rules, time zones, Ask/Rules/Bypass,
  versioned edits, pause/resume/cancel, immediate execution and execution links.
- **Plugins** shows activation diagnostics, commands, tools and dependencies. Schema fields
  retain saved secrets until explicitly replaced or cleared. Managed packages support
  install, check, activate, rollback and disable.
- **Integrations** provides Telegram Connections, Bot routing/access/delivery controls,
  and MCP catalogs and OAuth.
- **Settings & account** owns Human login, pairing, persona, conversation defaults and
  memory review. Member-token connections can read defaults without a platform login;
  persona editing requires the linked Human's platform account. Refresh connection
  preserves the selected workspace and conversation. **Providers** uses Nexus administrator authority for definitions,
  credentials, discovery, visibility, availability and explicit model tests.
- **Updates** checks Nexus deployment requirements and submits a checked candidate using
  an idempotency key. Progress reads never resubmit the upgrade. Host updates use OpenCode's
  existing updater. **Terminals** creates approved runner tasks and attaches to existing
  shells, including terminal tasks in conversation activity. Conversation terminals
  require Human write access for signaling; a viewer detaches when that access is lost.

`manageModels` remains host-controlled source configuration. `BridgeConfig.allowBypass`
can prohibit Bypass while leaving Ask and Rules available. Optional `iceServers` in the
bridge configuration supplies WebRTC ICE servers for terminal viewers.

## Extension UI modules

A runtime extension registers a local module directory during activation:

```ts
async register(api) {
  await api.registerWebUI("/absolute/path/to/webui")
}
```

Managed package manifests can instead set `"webui": "webui"`. The directory contains
an ES module named `index.js`; relative imports and assets resolve beneath the same
versioned directory. Assets cannot traverse out of that directory, including through
symlinks. The runtime serves only the currently active version.

```ts
export function register(ui) {
  ui.slots.register("settings.section", { id: "example", order: 20 }, () => {
    const element = document.createElement("p")
    element.textContent = "Extension settings"
    return {
      element,
      dispose() {
        element.remove()
      },
    }
  })
}
```

The typed contract lives in `src/management/modules.ts`. Slots include `main`,
`sidebar.panellist`, `settings.section`, `bots.item.config`, `plugins.item.config`,
`dock.tab`, `task.detail` and `conversation.header.utilities`. Lowest priority wins
within a slot/id cell; equal priorities are rejected. Contributions can update and
clean up their DOM. The module's AbortSignal ends on disable, replacement, workspace
change or shutdown. Commands use the scoped bridge and cannot export host credentials.

Register a selectable dock tab with a `key` and `title`. Call
`ui.dock.open(key, { id, params })` to open or update an instance. The panel receives
its `params`, current conversation and workspace, `visible` state, and an `actions`
element for controls beside that tab. It can update
its own params with `updateParams(params)` or register an async `beforeClose(handler)`.
Returning `false` keeps the tab open. Disabling the module removes its tabs and
disposes mounted panels. Existing `id`-only dock registrations keep their inline
outlet. Adding a title makes an `id` registration selectable as a tab.

## Code Layout Parity Review: management

The local settings shell in `src/settings/shell.tsx` follows the main app’s centered settings layout.
It uses public OpenCode Tabs for the sidebar and a Menu for section navigation on narrow screens.
The conversation dock uses the public OpenCode Tabs component in
`src/management/conversation-dock.tsx`. Conversation-scoped tab state and the
extension adapter live in `src/management`. The built-in tabs reuse the existing
task, activity, context usage, schedule and WebRTC terminal views.
The built-in panels use a shared sticky page header with room for actions and filters, grouped settings rows, and a
responsive form layout. Workspace, bot, routine, schedule, channel and terminal catalogs use these rows for their
metadata and actions. Inbox, Routines, Knowledge, Integrations and Channels use the public OpenCode segmented control
for their views. Text fields and JSON editors use public OpenCode field and input components.
The Nexus Providers page in `src/management/providers.tsx` opens credential, definition and model management in a
detail view inside the Providers tab.
Extension panel entries appear in its navigation, and conversation header utilities appear under **Conversation preferences**.
The `src/management` modules own management pages and the extension lifecycle.
Their service bridge boundaries live in `server/management.ts`, `server/setup.ts` and
`server/terminal.ts`. For standalone Vite, `server/standalone.ts` selects the service and
`server/desktop-config.ts` validates Desktop’s loopback connection settings.
These Nexus-specific surfaces stay in this package instead of
promoting adapters to the main app. Shared controls, session rendering and theme
primitives continue to come from the existing public UI packages. The terminal
panel parses program status through xterm in `src/management/terminal-program-status.ts`.
Built-in Coding, Checkpoints and Lifecycle hook settings use the same Plugins form. Atomic hook
groups are edited as complete JSON objects, following the runtime descriptors.
The Nexus Presets catalog in `src/management/presets.tsx` uses settings rows with a shared action menu.
The selected row expands in place for configuration and role edits. New presets start above the catalog.
`src/management/preset-tools.tsx` uses shared OpenCode checkboxes to edit the same draft as the Preset JSON editor.
`src/management/channels.tsx` and `src/management/knowledge.tsx` follow the Rho
WebUI Channels & Peers and Knowledge workbenches. The scoped management bridge
resolves the Personal Desk and lists memory across its speaker, agent, conversation
and workspace bindings. Edits and deletions send the collection and revision displayed
in the editor. Their gate, path and skill-name rules mirror the
runtime and live in `channels-model.ts` and `knowledge-model.ts`. Telegram reach
and peer management stay in the Integrations and Bots panels, and the Personal
Soul stays in Settings → Persona, so those cards only point at their owners.
`src/management/inbox.tsx` and `src/management/routines.tsx` follow the Rho WebUI
Inbox and Routines workbenches through the same bridge; snooze presets, bucket
flattening, rule summaries and attention-cap clamping live in `inbox-model.ts`
and `routines-model.ts`. Held decisions reuse the conversation `DecisionDock`,
the transcript preview reads the existing `/chats/<id>` snapshot and quick
replies use the composer's sealed prepare/inputs flow with steering delivery.
Installation defaults for runner, workspace and working directory are kept in
`src/management/settings.tsx`. Saving the default workspace there or in the
Workspaces catalog also switches the current workspace through `src/nexus/navigation.ts`.
The catalog marks the workspace selected in the conversation header and the saved installation default independently.
The terminal key strip and viewport fitting stay with the WebRTC viewer in
`src/management/terminals.tsx`. Output previews in
`src/nexus/output-files.tsx` use the shared file-media renderer.

Run `bun run test`, `bun run typecheck`, `bun run build` and `bun run test:components`
from this package. The nested repository's CI checks out a matching OpenCode workspace
and runs the same gates with isolated Chromium. Set the repository's `OPENCODE_REF`
variable (or the manual workflow input) to the matching host revision when coordinating
changes across these two repositories; its default is `dev`. Browser fixtures never
use a live account or replace the user's running service.
