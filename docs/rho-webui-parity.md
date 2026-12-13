# Rho WebUI behavioral review

This review uses `agents/rho/rho-webui` in Cybros revision
`add83efb145225aa497cbe39d8dc40523f8b943e`. The viewer runs independently of that checkout.

The latest review covers [held answers and Inbox replies](#held-answers-and-inbox-replies-december-13-2026).

## Held answers and Inbox replies, December 13, 2026

Reviewed viewer `d1e804bb` through `4bb20c04`. The Rho WebUI changes since `30e2ddebabf1` were dependency updates.

| Behavior | OpenCode implementation and evidence |
| --- | --- |
| Preserve an unfinished answer | Rho's `webui/features/conversation/question_form.js` saves control text before conversion. The shared `DockPrompt` in `src/nexus/decision.tsx` now keeps an unfinished number such as `1e` across navigation. Submission focuses the invalid field. Free text needs a non-space character and retains the author's spacing. |
| Resolve the intended hold once | Chat and Inbox use the same question draft cache implementation, scoped to the connection, conversation, run and task. Returning to a pending question restores zero, false and multiple selections. Acceptance or removal from the pending list retires its draft. The approval prompt owns Enter, and Inbox reports when a one-time approval succeeded but saving the site grant failed. |
| Keep replies with the selected thread | OpenCode keeps each quick reply in memory for that conversation while Inbox remains open. The browser test holds the first send open, types a follow-up, switches tasks and verifies both drafts after acknowledgement. Send waits for a writable view. The Settings tabs retain their own arrow navigation. |
| Explain missing chat access | The development service returned a valid Human platform account and no Human member credential. The standalone bridge now identifies the required token and where to supply it. Credentials remain in the host. |

The reference WebUI passed 459 tests. The viewer passed 499 unit tests, 183 Chromium component cases,
its typecheck and production build. The build reported CSS highlight and chunk-size advisories.
The live development service returned the four Inbox sections and both routine types. Conversation writes,
decisions and grant failures used local browser fixtures. The [runtime review](../../nexus-runtime/PARITY.md#scoped-mcp-and-nested-work-december-13-2026)
records the SDK comparison and the boundary between platform and member access.

## Artifact downloads and terminal Stop, December 8, 2026

Reviewed viewer `381b8ca8e383` with OpenCode `b92421c38a71` and runtime `2c07a4a6540b`. The Rho reference advanced its WebUI dependencies since the morning review. Two user-visible differences reproduced through the viewer.

| Behavior | Implementation and evidence |
| --- | --- |
| Save the file that was previewed | Rho's `webui/kernel/artifacts.js` exposes the preview's Blob for saving. Download in `src/nexus/output-files.tsx` used to fetch the runner path again, so a file modified after Preview could produce different bytes. The row now retains the Blob while its preview is open, ties it to the connection scope and artifact address, and identifies the filename in its accessible actions. The shared session-ui image and Markdown components still render the preview. The Chromium regression checks BOM and CRLF bytes, the number of fetches, closing the preview and switching variants with the same file ID and name. |
| Stop an attached terminal once | The initial live run showed Stopped while the Stop button was still actionable. `src/management/terminals.tsx` now disables controls when Stop succeeds and ignores an older detail or signaling update. A refused Stop remains retryable. The management component regression returns an old dispatched status after Stop and checks the mutation and signaling counts. The native PTY and existing WebRTC signaling continue to own the shell. |

In isolated Chromium on the development Nexus, Preview read a runner-backed Markdown file, then the file changed on disk. At both 390 and 1360 pixels, Download saved the original bytes after a normal refresh interval, with one bytes request per preview. The live terminal replayed output after reattachment and retained the original shell PID and variable. Stop was disabled on the first visible Stopped status. A fresh read showed the canceled run and task, closed signaling and an exited shell. Reload omitted the stopped terminal.

The viewer passed 497 unit tests, its TypeScript check, its production build and all 164 Playwright component tests. An overlapping Playwright run lost trace files because both invocations used the same results directory. The full rerun used its own output directory. The build reported CSS optimization and chunk-size advisories. The [runtime audit](../../nexus-runtime/PARITY.md#runtime-and-viewer-audit-december-8-2026) records the Rho, SDK and native service checks.

## Conversation recovery and dock, December 8, 2026

The audit started at UI `94bceeb8571d`, OpenCode `ce276b4b0937` and runtime `c070418e9c27`. The Rho WebUI tree matches the December 7 reference.

| Reference | Viewer behavior |
| --- | --- |
| `webui/kernel/submissions.js` and `test/conversation_actions_test.js` | An uncertain conversation creation keeps its original key, workspace and first-attempt time. Retrying after 24 hours or restoring an uncertain legacy create without a timestamp preserves the draft and directs the person to recent conversations. An explicit edit starts a fresh request. The controller regression counts writes across reload and on either side of expiry. |
| `webui/shell/dock.js` and `test/dock_test.js` | Built-in activity, usage, task, schedule and terminal views and registered extension tools open in conversation-owned tabs. The compact shell uses public OpenCode Tabs and the existing scoped readers, shared views and terminal transport. Its module API supports multiple instances, tab-specific controls, parameter updates, disposal and a close veto. Older inline dock contributions keep working. See the module examples in the [viewer README](../README.md#extension-ui-modules). |

**Verification.** The reference WebUI passed 459 tests in 54 files. The viewer passed all 494 unit tests in 66 files, its TypeScript check, its production build and all 162 Playwright component tests. The build reported CSS optimization and chunk-size advisories.

At 390 and 1360 pixels, the component fixtures opened distinct task and terminal addresses, switched conversations and workspaces, restored tab selection, exercised a close refusal and removed mounted content on access loss or module disable. Separate regressions check that replacing a tab's parameters removes stale keys and that a module can refresh the catalog during registration while other callers wait for it to finish.

**Live viewer.** An isolated Chromium session on the running viewer deliberately lost two responses from the real create endpoint. A retry one millisecond inside the receipt window returned the same conversation ID. A reload at exactly 24 hours retained the draft and made zero additional create or input requests. Usage and Activity opened in the scratch conversation at 390 and 1360 pixels. Cleanup returned HTTP 200 and the subsequent conversation read returned 404. The original viewer and service continued running.

The [runtime audit](../../nexus-runtime/PARITY.md#recovery-audit-december-8-2026) covers the other ten Rho packages and the SDK.

## Behavioral audit, December 7, 2026

Reviewed UI `06aeefe9c8df`, runtime `0da959d5e63b` and OpenCode `c685da43aa53` against Cybros `357ca2a3b93a`. The composer provider connection landed after the previous review. The following workflows passed through the existing Solid components and bridge.

| Surface | Observed behavior |
| --- | --- |
| Conversation, queue and decisions | Queue edits and reorders checked write authority and retained IDs. Refused edits preserved the draft. Approval and question responses targeted the displayed run and task. See `session-queue.spec.ts`, `request-prompts.spec.ts` and the server conversation tests. |
| Outputs, review, history and terminal | The viewer loaded earlier pages within the latest-nine history window, retained run and task ownership for outputs and review, and reattached the same terminal after reload in the browser fixtures. |
| Workbenches, management and schedules | Personal Desk, Inbox, Channels, Routines and Knowledge used the selected workspace and revision. The browser tests checked quick replies, revision conflicts, memory bindings, scheduled results, Bot/Preset editing and recovery from uncertain package and deployment writes. |
| Composer provider connection | With an empty model catalog, the user could start device authorization, recover from a rejected API key, refresh newly published models and explicitly choose one. The original draft and editor focus survived. The management Chromium case passed three times each at 390 × 900 and 1360 × 900 using fixture credentials. |

**Verification.** The reference WebUI suite passed 459 tests across 54 files. From the UI Git root, `bun run test` passed 490 tests across 64 files, `bun run typecheck` passed, and `bun run build` passed with CSS optimization and chunk-size advisories. On a fresh loopback port, `PLAYWRIGHT_PORT="$ui_port" bun run test:components --workers=2` passed all 158 cases. The compact app's host-title, model-management and bounded-history settings kept their documented behavior.

**Live queue.** A disposable Human scheduled two inputs in a private workspace on the development Nexus. The source viewer bridge edited one and reversed both, preserving both original IDs. Replaying the stale order returned HTTP 409. A fresh read through the Human SDK and a viewer reload in isolated Chromium at 390 px and 1360 px both returned the edited text in the new order. Provider and deployment writes used fixtures. The [runtime audit](../../nexus-runtime/PARITY.md#behavioral-audit-december-7-2026) records the shared service checks.

## Queue and workbench audit, December 6, 2026

Nexus UI `f36823d4c9d3` and OpenCode `f13f2b0d2f06` were compared with Cybros `48eb319ee249`. Its Rho WebUI and SDK trees match the reference pin `432341b36f06685ad3c0ecb6ad3be3d8a3185ce3`. The reviewed UI behavior aligned. Queue editing and reordering are native additions to the Rho workbench. The [runtime audit](../../nexus-runtime/PARITY.md#swarm-parity-audit-december-6-2026) covers the other twelve assignments, SDK comparison and live cleanup.

| Surface | Observed contract |
| --- | --- |
| Queue and authority | The composer queue in `src/session/composer/queue-panel.tsx` sends the reviewed order through `server/middleware.ts` and `server/nexus.ts`. The Nexus service's `Conversations::Inputs::Reorder#locked_reorder` validates the candidate set, including eligible bound steers. The bridge and Chromium fixtures cover retained IDs, a changed order, a pick-up during a drag and an intervening loss of write access. The draft survives a refused edit. Losing access prevents a pending edit or drop from sending a mutation. |
| Workbench and conversation | Chromium coverage exercised Personal Desk, Inbox, Routines, Channels & Peers and Knowledge, plus history, composer, decisions, output/review, schedules, memory, and terminal recovery. Management coverage included Bots, Presets, packages/plugins, providers and deployment. Provider and deployment actions ran through fixtures. |

From the UI Git root, `bun run test` passed 490 tests. `bun run typecheck` and `bun run build` passed with a Vite chunk-size advisory during the build. On a fresh fixture port from this checkout, `PLAYWRIGHT_PORT="$ui_port" bun run test:components --workers=2` passed all 157 Chromium cases. Focused coverage included 17 server tests and 56 Chromium cases. The six queue cases passed at both 390 px and 1360 px. Revoking access during editing or pickup was also repeated three times at each width.

On the development Nexus, a disposable Human scheduled two inputs in a private conversation. The UI bridge edited one and reordered both, retaining their original IDs. Submitting the previous order returned HTTP 409. On reload, the production viewer displayed “Second scheduled review” before “Edited scheduled review” in Chromium at both 390 px and 1380 px.

## Management and bridge contracts, December 6, 2026

Reviewed Nexus UI `7e20de1753` and OpenCode `fcba1b66758` against Cybros `48eb319ee`. The [runtime review](../../nexus-runtime/PARITY.md#contract-review-december-6-2026) records the matching Rho and SDK trees, reference test commands and live cleanup.

| Surface | Regression and verification |
| --- | --- |
| Managed packages | A lost response previously left other package cards actionable. An uncertain write now holds install and every package action until a fresh inventory read succeeds. A definite 4xx or a failed check leaves the previous usable inventory available. Accepted activation clears only its own submitted draft. Chromium verifies an omitted configuration, an explicit empty object and an edit made while activation was pending. Switching package versions also clears invalid JSON from the previous version’s editor. |
| Providers and deployment | An empty provider catalog previously had no creation path. Add provider sends the chosen ID and a null expected lock version. Refused writes keep the draft. A padded synthetic key is trimmed on submission and an all-whitespace key sends zero writes. A pending upgrade previously needed manual intervention after a lost response. A remount now polls deployment state, preserves the original key across unrelated receipts and clears it on the matching one. The browser fixture counts one upgrade write. |
| Conversation and terminal access | Prepared input submission, execution controls, promotion, decisions and lifecycle writes check the Human’s current authority. Reusing a valid ticket after access was revoked previously reached submission. The fixture observes HTTP 403 and zero downstream mutations after access revocation or when the installation starts requiring approval between prepare and submit. Terminal approve and signaling require writable access. Full-access Stop retains its archived or channel-owned conversation exception. Inactive workspaces refuse standalone force-stop. Tests cover read-only detail, retained Personal Desk writes and actual approval, cancel and stop counters. |
| Bot duplication | An editable duplicate form replaces one-click creation. The user can keep an external audience or select a personal copy, edit the display name and choose a handle up to 28 characters. Chromium verifies one typed command per attempt, a draft retained on refusal, and selection of the returned Bot on success. If the user has already left Bots, completion preserves the current panel. |
| Terminal reconnect | The original viewer read ICE configuration only once. Tests inspect actual peer constructors on replacement, verify fallback to the current projection after an empty response and check that failed or late responses create no peer. A real scratch terminal reattached after a browser reload and replayed its output on the same run and task. |
| Telegram receipts | A retired delivery issue remains visible with its original status. The active issue alone exposes Retry. The regression originally rendered two Retry buttons. |

**UI checks.** From `packages/nexus-ui`, `bun run test` passed 489 tests across 64 files. `bun run typecheck` and `bun run build` passed. Vite reported its large-chunk advisory. Using a fresh loopback `PLAYWRIGHT_PORT`, `bun run test:components --workers=2` passed all 154 Chromium tests. The standalone management spec passed all 40 tests. The seven management cases passed 70 runs with `--repeat-each=10 --workers=2`. The Telegram receipt case passed all ten repetitions. The focused server suite (`bun test ./server/conversation.test.ts ./server/management.test.ts ./server/reply.test.ts`) passed 16 tests and all 160 repetitions. The reference WebUI anchors `packages_test.js`, `nexus_test.js`, `deployment_test.js`, `seat_test.js` and `bots_test.js` passed 74 tests. The separate Rho environment terminal JavaScript file passed 16.

The OpenCode root `bun run check` passed all 43 typecheck tasks with existing lint advisories. `bun run lint:changed` reported zero findings in its allowlist. The nested UI checkout is outside that allowlist and was checked with its own tools. Both Git diffs passed `diff --check`.

**Live scope.** The browser used a standalone loopback viewer with browser activation enabled and a registration for the scratch source service. Its Human, Agent and workspace matched the intended private fixture. Pairing, Preset create/import, Bot duplication, an ACP handshake and terminal reconnect used the development Nexus. Provider, package and deployment write outcomes used local fixtures. The initial browser harness looked for a background navigation button while the restored terminal dialog was open. Waiting for the restored dialog produced the successful reconnect.

## Knowledge, terminal and management parity, December 5, 2026

The reviewed checkout started at `ef253e536b9d`. The production viewer used a private workspace and a separate OpenCode service connected to the development Nexus server.

| Surface | Verified behavior |
| --- | --- |
| Knowledge | The viewer listed the Personal Desk's Speaker, Agent, conversation and workspace documents. Each scope supported create, read, edit and delete. An edit using the previous document ID and version returned HTTP 409 in all four scopes. A stale workspace skill edit and delete also returned 409. Rendered forms kept drafts on conflict. At 390px and 1360px a real browser created, edited, reloaded and deleted a page with exactly two writes. |
| Terminals | A browser attached to the scratch runner over WebRTC, exercised Ctrl, Esc, Tab and the four arrow keys at 390px, and fitted more rows and columns at 1360px. Reattachment restored output on the same run and task. Stop reached a terminal state. Component tests also cover gap recovery and final program status. |
| Packages, Channels and Inbox | Untouched activation omitted configuration and explicit edits sent it. Simulated ingestion refreshed Channels. Quick replies steered running work. Browser tests checked each request payload. |
| Bots, Presets and Settings | An unavailable selection stayed visible, an unavailable replacement could not be saved, and unrelated edits survived catalog failures. Archived-only Bot history, runner, workspace and working directory controls used native operations. |
| Platform | The provider and deployment screens used the typed SDK-backed operations. A loopback server returned upstream status, body, conditional headers and retry metadata. Upgrade retry used the previously reviewed candidate and idempotency key. The live deployment was left running. |

The suite passed 145 Chromium component cases with two workers. Six focused cases passed ten repetitions each, and the deployment retry case passed ten repetitions. All 488 UI unit tests, the UI typecheck and production build passed. Runtime evidence and reference-test limits are in the [runtime ledger](../../nexus-runtime/PARITY.md#execution-and-recovery-parity-december-5-2026).

## Behavioral refresh, December 5, 2026

Reviewed from Nexus UI `4e7993af` and OpenCode `696ced8bde0` plus the working
trees. The [runtime ledger](../../nexus-runtime/PARITY.md#behavioral-refresh-december-5-2026)
records the complete reference range, SDK comparison and live member-plane checks.

| Reference behavior | Nexus UI implementation and evidence |
| --- | --- |
| Writable Personal Desk (`f03edbf56`, `3bb29fb57`) | The scoped bridge recognizes both current and legacy desk metadata. A personal desk exposes the ordinary composer controls. Bridge fixtures exercise the desk, named Bots and channel-bound conversations. |
| Held decisions in Inbox (`2b1f9081f`, `aa43abe62`, `6d58abe7f`, `d60672470`) | The Inbox uses the projected run to locate held work while keeping other decisions for the same conversation available. `DecisionDock` displays frozen tool input, target and effect profile. The component suite asserts the exact typed answer and destination, including zero, false, multichoice and an omitted optional field. |
| Knowledge review and publication (`6d984430c`, `7a5f425f2`) | Knowledge shows agent proposals and the current workspace's proposals. Approval sends the reviewed revision and ID. A stale revision surfaces the bridge's conflict message. The browser and management tests cover scoping, request payload and error handling. |
| Gate-mode edits (`3e35a2f07`) | The Channels editor omits allowlists from mode and enable writes so the runtime retains the latest stored values. |
| Terminal status (`98f87d519`) | The existing terminal panel consumes status via xterm and the authorized WebRTC input path. Parser tests cover framing, validation and lifecycle. A Chromium component exercises reconnect, prompt retirement, gap reset and the final status at narrow and wide viewports. |
| React translation scan (`4abc53f74`) | The reference check covers its own React source tree. Nexus UI adds terminal and decision labels through its existing Solid locale catalogs. |

The isolated live browser opened the same writable Personal Desk as the source
runtime in the scratch workspace at 1360 and 410 pixels. Cleanup and server
readback are recorded in the runtime ledger.

All 488 UI unit tests and 141 Chromium component tests passed. The typecheck and
production build passed. The build emitted CSS optimizer and chunk-size advisories.

## Behavioral follow-up, November 27, 2026

Reviewed from Nexus UI `031f65a4` plus the working tree and OpenCode `7779240bd5e`
against the unchanged reference `e2033ac9a`. The five Superagent workbenches and the
established conversation, approval/question, memory, schedule, Bot/Preset, plugin and
terminal surfaces retained their existing owners. No additional UI production gap was
found in this pass, and no React/layout port was introduced.

The companion runtime review corrected Unicode code-point truncation in channel
observations and routine fallback names, plus snooze's `Time.iso8601` grammar. Those
payloads retain complete emoji and the reference's accepted/refused timestamp forms;
the UI consumes them through the existing scoped management bridge.

Validation passed 453 unit tests with `NO_PROXY=127.0.0.1,localhost`, all 129 Chromium
component tests, the type check and the production build. The reference `rho-webui`
suite passed 458 JavaScript tests. The focused 29 inbox/routines and
channels/knowledge browser cases are included in the full component run. The
[runtime ledger](../../nexus-runtime/PARITY.md#behavioral-follow-up-november-27-2026)
records the corresponding 505-test runtime gate and the successful live member-plane
checks, including cleanup of the disposable workspace.

## Function verification, November 27, 2026

Reviewed November 27, 2026 against the unchanged reference `e2033ac9a` from Nexus
UI `7788a979` plus the working tree and OpenCode `06a85a30caf`. The five
superagent views and the older surfaces below were re-verified behavior by
behavior; the reference `src/views` still holds exactly the five workbenches, and
the only post-reshape reference commits are wire-field alignment and a gem
upgrade.

Corrections and additions:

- The Routines row previously attributed "edit with lock version" to the
  reference; the reference workbench has create/toggle/remove only, and the edit
  dialog with `expected_lock_version` and 409 draft retention is a Nexus UI
  extension. The row now says so.
- Time-routine cards gained the reference's Thread link opening the routine's
  conversation (`RoutinesWorkbench.tsx`), wired through the shell's conversation
  navigation.
- The Inbox skill-draft callout gained the reference's Review proposals button,
  deep-linking to Knowledge → Skills.
- Channel tabs are addressable: sources/telegram/peers round-trip through the
  page item and restore after reload, matching the reference's router-driven
  tabs.
- The reference's sidebar count badges, Knowledge mode-switcher badges, command
  palette and hero quick-start cards remain unported navigation chrome by
  decision; the shell nav, panels and composer cover the same workflows.

Validation passed 453 unit tests (the desktop-bridge case needs
`NO_PROXY=127.0.0.1,localhost` because the local Surge proxy intercepts loopback
requests), the type check, and 29 Chromium component tests across the
inbox/routines and channels/knowledge specs including the three new cases. The
[runtime ledger](../../nexus-runtime/PARITY.md#post-refactor-function-verification)
records the matching operations changes and the live verification against
`localhost:3000`.

## Superagent surfaces

Reviewed November 26, 2026 from Nexus UI `nexus_backend` and OpenCode `a82bc392ff8`,
against the reference's React 19 + Tailwind 4 reshape (`be87f819d`, `49f8f9700`,
`83f27843c`). The reference's four-tier IA (Personal Desk, Inbox, Routines,
Knowledge, with Channels & Peers in the footer) maps to panels in this UI's
management shell; the alignment is behavioral, not a React port.

| Reference behavior | Nexus UI owner and evidence |
| --- | --- |
| Personal Desk: one desk conversation per workspace, created on demand and opened | `management/shell.tsx` Personal Desk action → `personal_desk` operation → conversation navigation; runtime ledger records the desk's `memory_context` index mode and surface metadata |
| Inbox workbench (`src/views/InboxWorkbench.tsx`): needs_you/running/snoozed/done tabs with counts, master-detail, snooze presets (1h/+3h/tomorrow 09:00/indefinite), wake, Mark done, inline held-ask deck, transcript preview, quick reply, J/K/E/Enter keyboard, skill-draft callout | `management/inbox.tsx` + `inbox-model.ts`; `component-tests/inbox-routines.spec.ts` covers tabs/counts/selection, exact `until_at` payloads, wake, done, open-full-thread, sealed quick reply, held-approval answer and keyboard navigation |
| Routines workbench (`src/views/RoutinesWorkbench.tsx`): unified time+event list, act/check_in filters, active/check-in counts, create (daily `local_time`/`time_zone`, interval `every_seconds`/`starts_at`, event source+pattern), toggle, remove, Attention Policy modal (quiet hours + daily cap 1–100, fallback 6), observed events; Nexus UI adds edit with lock version | `management/routines.tsx` + `routines-model.ts`; the same spec covers both kinds, exact create payloads with a stable retry key, toggle/remove, stale-409 draft retention and the cap clamp |
| Channels & Peers (`src/views/ChannelsPeersWorkbench.tsx`): source cards with off/observe/auto gate, add/remove source, simulate event with outcome, durable outbox + drain, recent gate decisions, Telegram and Peers tabs | `management/channels.tsx` + `channels-model.ts`; `component-tests/channels-knowledge.spec.ts` covers the gate control payloads, add/remove with validation, `routed · explicit` outcome, outbox + drain settlements and observations. Telegram/Peers are informational cards pointing at Integrations/Bots plus a read-only bot list, because the shell owns panel switching |
| Knowledge (`src/views/KnowledgeWorkbench.tsx`, `SkillsProposalsPane.tsx`): memory wiki with folder tree, search/scope filters, Markdown read/edit with CAS save/delete, new-document validation; skills drafts banner with approve/dismiss; published skills show/push/remove; Personal Soul entry | `management/knowledge.tsx` + `knowledge-model.ts`; the same spec covers tree grouping, CAS payloads, 409 draft retention, path validation, draft approve (with/without workspace) and skill show/push/remove. Personal Soul points at the existing Settings → Persona editor |
| Memory bindings injection mode (`features/conversation/memory_bindings.js`): full/index select inside custom mode; custom saves `{mode:"index", bindings}` when index, `{bindings}` otherwise; disabled saves `{bindings: []}` | `nexus/memory-bindings.tsx` injection select, `server/memory.ts` schema and `server/middleware.ts` forwarding; the runtime ledger records the index-mode default on new conversations |

The reference's command palette and hero quick-start cards are navigation chrome
and remain unported by decision; this UI's shell nav and composer cover the same
workflows. The reference's T3 surfaces were removed upstream (`b2731b091`) and the
T3 panel, proxy mapping and tests were removed here in the same review; the
"Preset selection and T3 setup" ledger section below is retained as history.

The UI passed 452 unit tests and 67 Chromium component tests, the type check and
the production build. The new panels' bridge operations are proxied with the
established workspace and conversation guards (`server/management.ts`), with
server tests for the read/write allowlist.

## Portable Presets and fallback models

Reviewed November 24, 2026 from Nexus UI `27fef8c0` and OpenCode `6a8077b2f58`.
The Presets panel downloads both runtime exports under the selected Preset's name and keeps the
text preview and Copy action available. An import carries the filename and optional name override.
A refusal keeps the draft editable. A successful import opens the new catalog entry.
Project import shows the imported count and the path and reason for each rejected file.

The custom fallback list starts empty and keeps its own ordered draft, including unavailable model
names, through catalog refreshes and switches to either inherited or disabled policy. Saving sends
the policy selected in the editor. Opening another Preset initializes the draft from that entry.

Chromium downloaded a JSON Preset through the UI at port 4779 backed by the installed service.
A second UI on port 4796 used an isolated source-built service and the same live Nexus at port 3000.
It checked Markdown and JSON filenames and bytes against the selected catalog entry, retried a
rejected import using the filename, opened a renamed import, displayed a project-file diagnostic
and saved two unavailable fallback models in order. An independent Nexus profile-store read
confirmed the saved configuration. The disposable workspaces, catalogs and credentials were retired.

All 14 Rho WebUI Preset reference cases, 433 UI unit tests and 101 Chromium component cases passed,
as did the UI type check and production build. The two new Chromium cases also passed ten consecutive
runs each. The [runtime ledger](../../nexus-runtime/PARITY.md#project-presets-and-development-environment-commands)
records the scan, management command and development CLI contracts.

## Memory binding names and collection identity

Reviewed November 24, 2026 in the Nexus UI working tree based on `6eba7a80`, with OpenCode
`fef04675d02` and Cybros `79ff4f2da`.

The memory-binding editor follows the Rho WebUI's binding-name grammar in Chromium. A name containing
a space keeps focus in the invalid field and produces zero save requests. The collection picker shows the
name, scope and ID. Effective bindings show the resolved collection ID alongside the binding's access and
state. The Chromium case selects between two identically named workspace collections, keeps the draft
through a conflict, reloads, and checks the saved selection before and after loading the next catalog page.

On the source UI at port 4779, a Human opened a private workspace on Nexus at port 3000. The editor
rejected an invalid name, paged to two collections named “Parity notes” and saved the second.
After reload, the picker and effective binding displayed its ID. Independent Nexus reads returned that
ID for both the stored selection and the effective binding. Workspace deletion was verified by HTTP 404.

All 432 UI unit tests and 99 Chromium cases passed, along with the UI type check and build.
The reference memory-binding and seat suites passed 24 cases.

## Terminal recovery and structured questions

Reviewed November 24, 2026 from Nexus UI `f03ad71f` and OpenCode `27b1b2b39e4`.

The terminal picker lists runners advertising `terminal`. It pages standalone
runs newest first, preserving the cursor when all 20 candidates are filtered
or have disappeared. A pending creation keeps its workspace, runner and request
key across reload. In Chromium, two real WebRTC peers fed the same xterm
across a connection replacement. The screen retained earlier text until the
runner reported a new byte gap. Replaying that gap left the new text intact.

On the UI at port 4779, a private workspace on Nexus at port 3000 opened a
terminal on the installed OpenCode runner. After a reload, reattaching to that
terminal printed a variable set before the reload. Stop settled the task and
deleting the workspace returned HTTP 404.

The Chromium question regression enters multiline text, switches to read-only
and back, and submits a typed answer twice after the first attempt is refused.
The form preserves the draft and disables all fields during read-only access
and submission. The local conversation fixture receives the string, false, zero,
an explicit empty choice and an empty multichoice list. An unchecked optional
field is omitted. All 432 UI unit tests and 98 Chromium cases passed. The reference `rho-webui`
seat suite passed 20 cases and the `rho-env/test/webui` terminal suites passed 33.

## Live scheduled results

Reviewed November 24, 2026 from Nexus UI `732798d5` with OpenCode `f774b3dc494`
and Cybros `79ff4f2da`. The in-app browser on port 4779 displayed an empty
execution history after the installed CLI had run the job and Nexus had recorded
its completed child. Rho's `test/schedules_test.js` refreshes the job when its
parent receives the result.

Opening a job detail now follows its parent conversation. When the parent
version changes, the detail and the execution pages already on screen refresh.
A one-time job fired on the server clock with the editor open. A second live
check kept the prompt and typing focus through delivery, then opened the child
and displayed its answer. A concurrent CLI edit made the draft stale. Saving
returned HTTP 409, kept the draft, and preserved the CLI's stored prompt.

The Chromium regression checks delivery on a direct link, two pages of history,
editor focus, the original edit version, and navigation back to the parent.
The bridge regression distinguishes a version conflict from a rejected edit at
the current version. All 432 UI unit tests and 93 Chromium cases passed. The new
delivery case also passed ten repeats with two workers.

## Scheduled job drafts and detail links

Reviewed November 24, 2026 against `rho-webui` in Cybros `7a8243168`, from Nexus UI
`87936c92` and OpenCode `dfe362962c5`.

The schedule form starts with the selected conversation's model and permissions
and suggests a first run 30 minutes ahead. The proposed time and request key survive
a failed submission. An edit uses the observed lock version and sends only changed
fields, including an explicit null when the user clears the name.

A job's name opens its detail URL under the workspace. The UI reads that job and its
execution history by conversation and job ID, including after reload and beyond the
overview's pagination window. The Human's conversation access controls editing.
Execution links open the child conversation.

The in-app browser showed the selected model, Ask and a future first run on port 4779.
In a private workspace backed by the source service, Chromium reloaded a job link,
opened its history, cleared the name and verified the saved value through Nexus.
The Chromium suite covers the retry key and absolute time, scoped reloads, read-only
detail, history pagination and conflicting edits. The UI passed 432 unit tests and 92
Chromium cases. Rho's 15 WebUI schedule cases passed.
The [runtime review](../../nexus-runtime/PARITY.md#scheduled-jobs-and-operator-web-fetch)
records the stored policy and child execution.

## Answer files and recorded changes

Reviewed November 23, 2026 from Nexus UI `cfb68a7221` and OpenCode `58261aaef0c`.
Turn attachments, explicit file publications, generated images and files named in the
answer appear under that answer. An accepted child result keeps its published files
when its active variant changes. Child callback messages also show these files. Downloads recheck the selected answer and use the
viewing Human’s credential. Browser screenshots, web fetches and MCP captures remain
available in task activity.

Recorded review uses the answer’s original runner IDs. A fork can read an inherited
answer when the run identifies that exact inherited turn. Checkpoint restoration requires
a retained local task in its owning conversation. Review comments preserve the recorded
runner, root, base, run, turn and variant.

`server/outputs.test.ts` covers the cutoff, out-of-order captures, reverts, legacy
task patches, fork ownership, denied child access and downloading the accepted child’s
image. `component-tests/nexus-chat.spec.ts` switches variants with a read pending,
downloads the image, opens a task-only capture and quotes a line from the original
runner into the draft. The UI suite passed 430 unit tests and 90 Chromium component
tests, and the type check and production build passed. Rho’s turn and Git review
JavaScript suites passed 24 cases.

The source bridge also read a real fork and downloaded a 70-byte PNG from the accepted
child variant after replacement. Its SHA-256 matched the uploaded bytes. These reads
used seeded history on an isolated Nexus server because port 3000 was unavailable.
The [runtime ledger](../../nexus-runtime/PARITY.md#recorded-changes-and-published-outputs)
records task timing precision and the eleven-package check.

### Verification on localhost

On November 23, 2026 an isolated Chromium profile opened the source UI against the
paired service and development Nexus at `localhost:3000`. It downloaded the runner’s
published text and a seeded child image, checked their bytes, reloaded the answer and
quoted a recorded patch into the draft with the original runner, run, turn and variant.

Switching the real child variant while its old file response was delayed retired the
old listing. The stale download returned HTTP 409. The parent kept the accepted image.
Hiding the child removed the parent’s file and made its download return HTTP 404.
Screenshot, web-fetch and MCP captures remained downloadable in their own task views.

A new bridge regression covers a checkpoint captured before the run first changed
a file. Chromium restored that exact live run after the fix. It also restored a
two-file run with one baseline. A seeded answer containing two distinct checkpoints
from real writes and shell work exercised both labeled buttons and their on-disk results.
The full suite passed 431 unit tests and 90 Chromium component tests, the type check
and the production build. The private verification workspace was deleted.

## Conversation history

Reviewed November 23, 2026 from Nexus UI `e6f777e0` against Cybros
`4053db620`. The bridge reads backwards in 36-turn pages until it finds
nine user dialogs or reaches a short page. Hidden earlier dialogs within
a fetched page also make **Load earlier messages** available. Loading a
short final page removes the control even when Nexus returns its first
position as a cursor. Refreshing preserves the expanded history and its
exhaustion state.

The Chromium case in `component-tests/nexus-chat.spec.ts` opens a short
conversation, switches to a longer one and prepends two pages. It checks
the screen position of the original prompt as offscreen messages acquire
their rendered heights. A new reader gesture releases that position.
`src/nexus/chat.test.ts` exercises eight, nine and ten dialogs on a short
page and backfilling past kernel receipts. `src/nexus/controller.test.ts`
covers a refresh and a conversation switch with an older page in flight.
Rho's conversation panel passed 13 reference cases and its Ops history routes
passed 27. Nexus UI passed 426 unit tests, 90 Chromium component tests, the
type check and the production build.

## Workspace schedules

Reviewed November 23, 2026 from Nexus UI `cdedd54c` against Rho's
`webui/features/schedules/page.js`. Opening or refreshing the Schedules panel
reads up to five workspace pages of 100 jobs. Active jobs from the loaded pages
are sorted by their next run time. **Load more jobs** continues from the saved
cursor. Each job links to its owning conversation by title or ID, displays its
last error when present and links to the latest child execution.

The bridge test in `server/management.test.ts` checks the workspace limit and
cursor sent to Nexus. The Chromium schedules cases in
`component-tests/management.spec.ts` put the earliest active job on page two,
load a sixth page on demand and open its latest child. They also exercise
execution-history pagination and read-only controls. All 422 UI unit tests,
87 Chromium component tests, the type check and the production build passed.
Rho's jobs-page and schedules reference suites passed 20 tests. The [runtime
review](../../nexus-runtime/PARITY.md#scheduled-executions-and-adaptation-inspection)
covers Telegram control of an occurrence on live Nexus.

## New conversation defaults

Reviewed November 23, 2026 against Rho's `webui/features/settings/advanced.js`
and `kernel_tools.js`. Nexus UI keeps field edits against the last settings
read. A save sends the changed fields, and a reconnect in the same scope
retains the draft. Default and title model controls keep saved references
visible when discovery fails or the reference retires.

The authenticated bridge reads the kernel catalog with the selected Human
credential. The settings form groups its canonical tool names, includes saved
names missing from discovery, retains the order of kept selections and
appends additions in catalog order. The two-page Chromium regression covers
a delayed catalog, failed discovery, a refused save, independent field edits
and a reconnect. The bridge tests cover catalog order, scope changes and
the native validation message returned for an invalid adaptation row.
Opening Settings while the first connection is pending keeps the panel open
when the workspace finishes loading.

Two live Chromium pages exercised the same source bridge. One page delayed
its catalog response and saved an unknown adaptation. The runtime refused it
with HTTP 400 and the form retained the text and displayed the reason. The
second page received a controlled catalog failure and saved its subagent
setting. Reconnecting the first page displayed the new subagent value and
kept its adaptation draft. Correcting the adaptation then saved only that
field.

On `localhost:3000` the source UI displayed the catalog of 25 tools across
10 groups. An operator unchecked `nexus.memory.read` in Chromium. The sealed
first model request of a new ACP conversation omitted `memory_read` and
included `memory_write`. It also included the editor's callable MCP tool.
The [runtime ledger](../../nexus-runtime/PARITY.md#editor-mcp-and-workspace-run-listing)
records the resulting execution. All 417 UI unit tests and 86 Chromium
component tests passed, along with the UI type check and production build.
The Rho advanced-settings and settings-page reference suites passed 23 tests.

## Composer drafts and model selection

Send captures the text in the composer immediately. The operator can type the
next draft while Nexus creates the conversation, prepares the reply or accepts
the input. Acceptance clears the submitted text only if it still matches the
draft. Text entered during creation follows the new conversation. Retrying an
unchanged uncertain send reuses its input key, preparation ticket and model choice.

The model control shows the active answer variant's explicit pin or Automatic.
Run settings also show the model that actually answered, including a fallback.
A retired pin stays visible until the operator changes it. Selecting Automatic
clears a pin on the next input. Existing browser tickets and older drafts keep
their original meaning across reloads.

All 415 UI unit tests, 85 Chromium component tests and 67 Rho WebUI reference
tests for conversation actions, the composer and its lifecycle passed. The UI
type check and production build passed. The source bridge also sent and replayed
a model pin, an explicit clear and a follow-up using Automatic against live Nexus.
The [runtime ledger](../../nexus-runtime/PARITY.md#runner-placement-and-model-selection)
records the corresponding receipts and cleanup.

## New chat runner selection

A fresh draft starts with the operator's selected runner or the runtime's own
runner when the operator has cleared the selection. The selector shows each
runner's name, presence and local ownership. An unavailable choice leaves the
selector empty. A manual choice survives a draft reload, and retrying a lost
creation receipt keeps the original runner even if the operator changes the
default.

The source UI bridge read the installed service's single online runner and
created a scratch conversation on `localhost:3000`. Reading the conversation
back through Nexus confirmed its default runner. A Chromium fixture exercised
two runners, the remote default, a manual local override and draft reload.
The bridge and controller tests also cover a cleared selection, missing runner
and lost receipt. All 413 UI unit tests, 84 Chromium component tests, the UI
type check and production build passed. The Rho WebUI runner fixtures passed
7 tests. The [runtime ledger](../../nexus-runtime/PARITY.md#conversation-streams-and-browser-references)
records the corresponding live execution checks.

## Model context recovery and child navigation

An unresolved model task with `provider_context_overflow` shows recovery
guidance in the activity row and its task detail. The detail also shows the
original diagnostic as text. The guidance names the model provider's input,
combined context and output limits. Resolved failures, absorbed failures
and tool failures retain their own diagnostics.

The child list provides an Open action for busy and idle children. Opening
a child uses the current workspace and connection and applies that child's
write permissions. Browser Back returns to the parent with its draft intact.

`server/conversation.test.ts` checks recovery against the run and task
projections. `component-tests/nexus-chat.spec.ts` exercises both child states,
read-only composition, draft restoration, and a diagnostic containing HTML.
These cases used controlled bridge responses in Chromium. All 411 UI unit
tests, 82 Chromium component tests, the UI type check and production build
passed. The pinned WebUI's task, seat and background suites passed 36 tests.
The [runtime verification](../../nexus-runtime/PARITY.md#mcp-catalog-previews-and-development-streams)
records the live Nexus check.

## Usage and cost-limit recovery

The reference `test/usage_test.js` and `test/seat_test.js` passed all 28
cases at this pin. The OpenCode context dialog shows the latest successful
request's occupancy, provider/model and token counts separately from the
conversation's cumulative totals. Cache creation and uncached input have
their own rows. The cache hit rate is a percentage. Cost preserves the ledger
decimal and account unit, and incomplete cost is labeled as a known subtotal.
The header tooltip falls back to cumulative tokens when the latest request
has no token count.

In Tools and activity, an unresolved model step held by the conversation cost
limit links to the conversation's limit editor on the paired Nexus origin.
Retry and Abandon act on that run and task key. An absorbed tool failure or
an already-resolved model failure offers neither action. The scoped bridge
checks that the run belongs to the selected conversation.

**Browser and bridge tests.** `component-tests/nexus-chat.spec.ts` covers a
fallback model, exact decimal subtotal, zero and missing counts, cumulative
token fallback, the limit-editor destination and an explicit retry.
`server/conversation.test.ts` checks model and tool failures, resolution and
foreign-run ownership. All 408 UI unit tests and 81 Playwright component tests
passed, along with the UI type check and production build.

**Live Nexus.** Chromium opened the source UI through its authenticated
bridge against `localhost:3000`. The scratch conversation displayed zero
requests and zero cache creation tokens. The cache hit rate and actual model
were unreported. The cost-held task and retry used a controlled run fixture.
The [runtime verification](../../nexus-runtime/PARITY.md#delegation-browser-snapshots-and-conversation-controls)
records the live cost-limit changes and cleanup.

## Approvals and task inspection

The Rho WebUI at `3ee723203` has the same source as the previous pin,
`42a2ecb2c`. This review used the following entry points.

| Rho WebUI reference under `test/` | OpenCode workflow | Regression |
| --- | --- | --- |
| `router_test.js`, `conversation_lifecycle_test.js`, `composer_test.js` | Workspace and conversation navigation, history, drafting, sending and queued inputs | `component-tests/nexus-chat.spec.ts`, `component-tests/composer.spec.ts`, `src/nexus/controller.test.ts` |
| `seat_test.js`, `task_test.js` | Approval card, site grant and expanded task in Tools and activity | `component-tests/nexus-chat.spec.ts` exercises the callable and external account in both views, the local site-grant button, and Enter/Escape focus. `server/conversation.test.ts` and `server/nexus.test.ts` exercise task ownership, the connection ID fallback and site eligibility. |
| `turn_test.js`, `git_review_test.js` | Published files, output previews, recorded changes and sealed requests | `component-tests/nexus-chat.spec.ts`, `server/conversation.test.ts` |
| `settings_page_test.js`, `presets_test.js`, `bots_test.js`, `modules_test.js`, `slots_test.js` | Management shell, saved settings, extension registration and outlets | `component-tests/management.spec.ts`, `server/management.test.ts` |
| `rho-env/test/webui/` terminal contracts | Terminal viewer, access changes and reattachment | `component-tests/management.spec.ts`, `src/management/terminal-stream.test.ts`, and the runtime's real WebRTC/PTY tests |

**Development Nexus.** The production decision and task projections read a
real held `notes_read` call from a scratch Bot conversation. The target had
remote tool name `web_fetch` and its captured account label. An authenticated
source service also returned two held tasks on different MCP connections,
including one without a label. The [runtime ledger](../../nexus-runtime/PARITY.md#approvals-task-inspection-and-editor-replay)
records the rename test, the local peer setup and the Nexus task change.

**Browser and unit fixtures.** The browser displayed the same connection,
account and remote tool in the approval card and its expanded history entry.
Escape on a child button left the card open. Enter on the card approved the
remote call. Enter on the local site button requested the literal site grant.
All 407 unit tests and 81 Playwright component tests passed. The new browser
case also passed three consecutive runs. The UI type check and build passed.

## Preset selection and T3 setup, November 21, 2026

> Superseded November 26, 2026: the reference removed `rho-t3` (`b2731b091`) and
> renamed the seed Presets (Probius→Personal, Adjutant→Peer). This section is
> retained as history; the T3 panel and its bridge mapping no longer exist.

The Presets panel reads `preset.tools` through the existing scoped management
bridge. Kernel and application selections share the authored `tools` field.
Runner selection has its own inheritance switch. Each MCP checkbox identifies
its connection and remote tool. Advanced JSON and the controls edit one draft.

The Integrations panel reads `t3.status`, `t3.projects` and `t3.agents`.
It saves a project through `t3.project` or `t3.create` and a default agent
through the existing extension configuration writer. A declared runtime
refusal now reaches these controls through the management bridge.

### Fixture verification

The Chromium management tests exercise inherited and explicitly empty tool
lists, missing and previously saved tools, two MCP connections offering
`read`, independent connection and tool exclusions, discovery failure with
unsaved edits, advanced JSON, save and reload. T3 tests exercise unavailable
saved choices, disabled providers, a refused project selection, refresh with
a draft, recovery and clearing the default agent. A project discovery failure
leaves the independently discovered coding agents selectable. The bridge test
exercises the OpenCode client's declared error response and checks the operator
receives the path refusal and its HTTP status. All 407 UI unit tests and 80
browser tests passed, including 22 management tests. The UI type check and
production build passed.

### Development Nexus verification

Chrome opened the source UI against an isolated OpenCode service paired to a
scratch Agent on `localhost:3000`. The editor saved `memory_read`, selected
the Preset for Main and reopened the saved choice. Nexus assembled exactly
`memory_read`, and the admitted input retained that allowlist. Two isolated MCP
peers offering `read` produced distinct saved exclusions.

The T3 form selected a project and the `Codex` default from an isolated
HTTP/WebSocket peer. A relative path displayed the runtime's absolute-path
refusal. A padded absolute path created one project, recovered its ID through
discovery after a truncated response, and reopened with both selections after
reload. The scratch integrations were disabled, the workspace deleted and the
Agent removed. Its credentials were revoked.

## Schedule edits, November 21, 2026

The schedule editor sends the fields the operator changed and the version they
opened. Editing the prompt preserves the server's model, inherited permission
and exact clock. An interval change retains the fractional seconds in its saved
start time. The first-run control accepts edits to the second. A rejected save
keeps the draft and displays the conflict.

`component-tests/management.spec.ts` exercises these behaviors against the
production form, including the outgoing management payload. Live verification
used the source management bridge and an isolated OpenCode runtime connected to
development Nexus. A prompt-only edit preserved the timestamp
`2030-03-04T05:06:37.123000Z`, model, name and approval mode. Reusing the
original lock version returned HTTP 409 and preserved the accepted edit.
The scratch schedule was canceled, its workspace deleted and its agent removed.

All 407 UI unit tests and 78 browser component tests passed, along with the UI
type check and build. The companion runtime review is recorded in
`packages/nexus-runtime/PARITY.md` in the OpenCode checkout.

## Earlier verification

The previous November 21 review passed 406 UI unit tests, 77 browser component
tests, and the UI type check and build. It covered model adaptations and
declarations at Cybros revision `a91c63f44`, which shares the current Rho tree.

An earlier verification passed all 403 UI unit tests and 69 browser component tests,
the UI type check/build, 312 runtime conformance tests with real Chromium/WebRTC,
the runtime type checks/build and root `bun run check`. The recorded Git-review
regression now clicks the shared component's line-number gutter and explicitly
waits for its comment editor. Clicking code text retains the shared component's
text-selection behavior. Comment submission
still records the correct turn and variant; the corrected case passed three repeats.

The additional pass corrected three WebUI behavior gaps: failed browser modules
retain their failed version across inventory refreshes until replacement or
disable/re-enable, blank nullable plugin text restores the default with an unset
operation, and plugin maps retain saved dynamic entries alongside declared
properties. New browser regressions failed before the fixes and passed three
repeats afterward. Failed module registration removes partial contributions;
disabling the module also clears its diagnostic.

Answer-file paths now pass unchanged to the runtime operator, which resolves them
against the conversation's stored environment instead of a global runner default.
Bridge and runtime regressions cover the differing roots, local/remote runner
selection and refusal of paths outside the bound root. The runtime pass also fixed
Telegram job prompt preservation and time/control argument validation. These checks
used local protocol/browser fixtures without restarting or changing either live
service. No new public API or configuration key was needed.

Live verification after rebuilding the managed service used Nexus at
`http://localhost:3000` and an isolated development UI. A real answer's file link
previewed and downloaded exact bytes from its conversation's bound directory,
including after reload; the service refused parent, hidden and outside-root paths.
Nullable plugin text saved an unset operation and restored its runtime default.
The disabled MCP extension's saved dynamic URL field remained editable, persisted
across reload and was restored afterward.

That live cross-plugin workflow exposed one additional bug: selecting another
plugin changed its heading but retained the previous configuration form and draft.
The configuration form now uses a Solid Show keyed by extension ID, so changing
extensions replaces its form and draft while refreshing the same extension keeps
unsaved edits. A browser regression failed before the fix; it and the existing
refresh/draft regression each passed three repeats afterward. The live switching
and refresh workflow also passed. The full UI suite passed 403 unit
and 69 browser tests, type checking and build; root `bun run check` also passed.

The production Telegram parser created/edited real Nexus schedules with exact
multiline prompts and rejected malformed controls without changing their state;
the UI retained the prompt and paused state after reload. This exercised parser
calls with a temporary owner Bot, without external Telegram transport. The module
lifecycle check used a browser-only controlled module alongside the live service
inventory, verifying rollback, retained failure, disable/re-enable and replacement
without installing a service package. Temporary schedules, Bot, workspace, profile
records and files were removed; plugin values were restored and pairing/defaults
were unchanged.

This pass also checked the reference WebUI's navigation/history, queued inputs,
approval/questions, activity and output inspection, memory, schedules, Bots/Presets,
extension slots/settings and terminal contracts against the existing UI and bridge
owners below. The runtime review corrected ACP permission-title fallback, Unicode
MCP naming and whitespace in T3 selections. Live Bot creation exposed a separate
handle mismatch: stable names must reserve four of Nexus's 32 characters for `bot-`.
The public creation/duplication schemas and UI now enforce the 28-character limit;
duplicate names reserve space for `-copy`. A schema regression and three repeated
browser cases cover both paths. Client generation was run from `packages/client`.

Live checks used the standalone UI's existing server-side Human credential. A
model-driven Code Mode call printed one approved bash result, retained structured
false, and supplied an unpredictable UUID to the next sealed request and the UI
answer after reload. A scratch counter confirmed one bash execution. The production
terminal transport retained shell state/output across reattachment and Stop settled
the task. Memory selection, schedules, file publication/download and Bot Home
Workspace/Preset/duplication checks also passed. Temporary resources were removed;
service pairing and defaults were preserved without restarting the service.

The reference production source and tests are unchanged from the previous baseline;
the intervening changes only update Ruby dependencies. Task inspection now also
shows the runtime's structured output, preserving false, zero and null separately
from ordered printed output. The existing approval/reload browser regression covers
all three values without another submission or decision. The scoped bridge test
verifies that task projection retains structured false.

| Reference behavior                                                                                                      | Nexus UI owner and evidence                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Workspace selection, new workspace, browser history, remembered selection, conversation and panel links                 | `nexus/navigation.ts`, `management/shell.tsx`; browser regressions cover reload, Back/Forward, cache restoration, workspace changes and Bot/plugin item links. A new workspace opens without changing the runtime default.                                                                                                                                         |
| Persistent history, drafts, message admission, uncertain sends, queue/steer delivery, modes and approvals               | `nexus/controller.ts`, `server/middleware.ts`, `server/input-policy.ts`, `server/reply.ts`; controller, bridge and browser regressions preserve captured retries. Fresh drafts reread the runtime's mode defaults and availability.                                                                                                                                |
| Read-only Human/Bot/channel/Side views, archive state, Stop and artifact access                                         | `server/nexus.ts`, `nexus/controller.ts`, scoped bridge checks and browser regressions; Human access governs edits, Stop and terminal signaling. Access revocation closes the feed and blocks captured retries without losing drafts. Full-access archived chats retain Restore. Private Bots retain the channel boundary.                                         |
| Parent snapshots, background receipts, retained/pruned turns, execution inspection, branches, typed questions and usage | `nexus/chat.ts`, `transcript.tsx`, `activity.tsx`, `decision.tsx`; existing projection, controller, request-prompt and browser suites exercise these production components.                                                                                                                                                                                        |
| Published files, text paths, image/Markdown previews and recorded Git review                                            | `nexus/output-files.tsx`, `server/outputs.ts`, `server/activity.ts`; output ownership and slow-variant browser regressions retain each capture with its answer.                                                                                                                                                                                                    |
| Conversation memory bindings                                                                                            | `nexus/memory-bindings.tsx`, `server/memory.ts`; automatic/custom/disabled selections, scope and collection sources, optional subjects, access, collection pagination and effective-state display. Conflicts preserve the draft; read-only views expose no save action.                                                                                            |
| Workspace and conversation schedules, models, rules, executions and lifecycle controls                                  | `management/schedules.tsx`, scoped Human reads in `server/management.ts`, and the runtime schedule commands; active rows sort by next run, finished/read-only rows keep history, executions page, and model edits preserve unchanged captured controls.                                                                                                            |
| Bots, Home Workspace, Presets, roles, welcome messages, history and shared policy                                       | `management/bots.tsx`, `presets.tsx`; item-link regressions preserve saved selections while catalogs arrive. External audiences stay fixed, unavailable Home Workspaces remain visible, and new conversations require an available Home Workspace. New Bot restores its default Preset, Subagent setting and empty history.                                        |
| Plugin configuration, secret retention, packages and dynamic browser contributions                                      | `management/plugins.tsx`, `fields.tsx`, `modules.ts`, `slot.tsx`; browser regressions cover failed drafts, retained secrets, relative imports, replacement, disable and item restoration.                                                                                                                                                                          |
| Settings, account actions, integrations, providers, terminals and deployment updates                                    | `management/settings.tsx`, `integrations.tsx`, `providers.tsx`, `terminals.tsx`, `updates.tsx`; member-token Settings skips unavailable persona calls, and reconnect retains the selected workspace/chat. Server and browser tests retain terminal authority boundaries. Upgrade recovery keeps the checked request across reload and never resubmits from a read. |

The compact interface continues to use public OpenCode UI/session components. Its management pages and
fragment addresses preserve the embedding host's path, query and relative assets. OpenCode owns host updates,
local bridge authentication and Human sign-in; the browser receives no Nexus or service credential. Rho's
separate web password gate and installer are not duplicated. The source-controlled model-management policy,
host document-title control and existing nine-dialog history behavior are retained.

The small supporting Protocol change adds schedule models, execution cursors and the runtime's conversation
default read. Clients were regenerated through `packages/client`; generated files were not edited manually.
Nexus API clients own memory selection, schedule reads and permissions. OpenCode Code Mode remains the executor.

Earlier validation passed: 403 UI unit tests, 64 browser component tests, 309 runtime conformance tests
with real Chromium and WebRTC, the UI type check/build, the runtime's official TypeScript check/build,
and root `bun run check`.
Root lint retains 227 existing advisory warnings and zero errors. The UI build retains existing CSS and chunk-size advisories.
An unchanged attachment-menu focus test failed in the first browser run, then passed three isolated repeats
and the complete browser rerun. This alignment check used local fixtures and did not change live account state.

Latest live testing used development Nexus at `http://localhost:3000`, the rebuilt managed OpenCode service,
and an isolated development UI. Real browser checks covered Human read-only and revoked access, draft
retention, member-token Settings, reconnecting the selected workspace/conversation, archived-chat restoration,
and saved external Bot audiences and Home Workspaces. A real runner terminal delivered shell output through
WebRTC; reload reattached to the same shell with output history and a preserved shell variable. Stop canceled
the durable task and terminated the shell process; another reload showed the stopped task without opening
a shell. These checks used the existing runtime and native terminal facilities without restarting either
managed service. Temporary workspaces, conversations, Bots and terminal tasks were cleaned up, and the runtime
default workspace and Agent were unchanged. No deployment upgrade was started.

The joint runtime/UI review also found that seeding a title from the first prompt suppressed the runtime's
automatic title attempt, and that an idle metadata update could remain invisible without a transcript event.
New chats now leave the title empty; the selected conversation rereads HTTP state every three seconds,
with cleanup on navigation, teardown and authoritative access denial. A clock-driven browser regression
checks metadata and access changes without stream events and verifies that access loss stops the reads.

Joint live checks generated a runtime title and observed it before and after reload; drove native OpenCode
Code Mode through nested bash calls, Human approvals, file publication and a scoped download with matching
bytes; created, edited, paused, resumed and explicitly ran a scheduled job, then opened its execution; and
persisted disabled, custom and automatic memory selections. Terminal connection, reload/reattachment and
Stop were rerun successfully. Code Mode's declaration now explicitly explains that returned JSON is UI-only
and that results needed by the model must be printed rather than obtaining text by repeating effects.
Temporary workspaces, schedules and terminal tasks were removed, with the managed services and defaults intact.
After rebuilding and restarting the managed service, a live UI request verified that the model received
the updated Code Mode declaration. One approved native bash call printed an unpredictable token; Code Mode
printed the observed result and retained literal `false` as structured output. The next sealed model request
contained the token, and the UI answer returned it and survived reload. The scratch execution counter and
durable task records both confirmed exactly one bash execution. The temporary workspace and scratch files
were cleaned up, with service pairing, the Agent and the default workspace preserved.

`component-tests/nexus-chat.spec.ts` now covers the same UI workflow with deterministic bridge records:
one input and approval, printed Code Mode output, the next sealed model request, and reload without
resubmission. Runtime regressions verify the published output instructions, one native child operation
under duplicate notifications, and printed observations alongside structured false, zero and null.


The built-in execution settings pass exposes Coding, Checkpoints and Lifecycle
hooks through the existing Plugins form. Atomic hook groups use the JSON editor,
so required fields are saved together. A browser regression drives the actual
runtime descriptors and configuration writer to verify defaults, save/reset,
persistence across reload, malformed JSON and draft isolation between plugins.
The keyed form remount correction already present in the working tree was retained.
Validation passed all 403 unit tests, 70 browser tests, the UI type check and build,
and the root check, alongside 316 runtime conformance tests. Runtime settings and
execution remain owned by `packages/nexus-runtime`; no new bridge endpoint is needed.

The new settings browser case passed ten repeats with two workers. Live source-runtime
checks separately verified native Code Mode output, configured and explicit shell
timeouts, Until, lifecycle hooks, checkpoint restoration, disabled announcements
and a Human-approved bash task. Temporary Nexus resources were removed without
restarting the installed service or changing its pairing and defaults.


After the managed service was rebuilt and restarted, live browser verification
confirmed Coding and Lifecycle hook settings save/reload through the production
bridge. The resulting bash timeout was enforced by the installed runner. A real
model Code Mode call ran bash once, retained structured false and produced an
answer that survived reload. Human approval, captured timeout changes, checkpoint
budgets/restore/disablement, coding disablement, MCP-backed lifecycle hooks and
Until's configured timeout were checked against live Nexus. Original settings and
pairing were restored and temporary workspaces/resources were removed. The service
retained a generic last-error marker that predated verification; HTTP inbox reads
and all tested live behavior passed.
