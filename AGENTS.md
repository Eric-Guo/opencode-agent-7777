# Repository Guidelines

## Project Structure & Module Organization

7777 is an independent SolidJS/Vite repository under `<repo-root>/packages/7777`. Use `packages/thape-web/app` and
`packages/desktop-electron` as references only. Builds, tests and runtime code must work without their source files.
Keep assets in `public/`. Vite maps `@` to `src/`. The entry points are `index.html` and `src/entry.tsx`,
with global styles in `src/index.css` and ambient types in `src/env.d.ts`.

Standalone builds write to `dist/`. The shared build compiles this checkout and its `plm-meeting` sibling into
`dist-shared/`, with HTML under `sigma-agents/` and assets merged into the desktop's `assets/`. TypeScript writes
declarations to `node_modules/.ts-dist/`. Do not commit `dist/`, `dist-shared/`, `node_modules/` or `.turbo/`.

## UI Component Ownership and Reuse

- Prefer public exports from `@opencode/ui` and `@opencode/session-ui`. Other component packages such as
  `@opencode/gui-plugins` and `@opencode/gui-extensions` are also eligible when they expose the needed public API.
- Keep compact components, adapters, fixtures, stories and tests here. For example, the permission and question
  prompts in `src/session/requests/` own their behavior and reuse the shared `DockPrompt` shell, controls and styles.
  Only move components upstream or add shared components or exports when the user explicitly requests that scope.
- Consult `<repo-root>/packages/thape-web/app/AGENTS.md` when aligning with the main app. When moving, splitting or adding
  a feature that also exists there, follow its filename and module boundary. For a deliberate difference or a
  7777-only feature, update the [README parity review](README.md#code-layout-parity-review) in the same change.
- Use the [parity guide](docs/code_parity.md) to locate shared and local responsibilities. Keep it focused on
  current module boundaries, open decisions and repeatable checks. Leave historical verification results in Git.

## Build, Test, and Development Commands

Use Bun from the monorepo root or this package.

- `bun run dev`: start the Vite dev server on port `4777`.
- `bun test`: run the colocated Bun test suite.
- `bun run build`: build the package with Vite into `dist/`.
- `bun run build:shared`: build both sibling checkouts into `dist-shared/`.
- `bun run serve`: preview the production build locally.
- `bun run typecheck`: run `tsc -b` using `tsconfig.json`.
- From the repo root, use `bun --cwd packages/7777 <script>`.

## Coding Style & Naming Conventions

Write TypeScript with `strict` mode assumptions and SolidJS JSX (`jsxImportSource: solid-js`). Prefer `createStore` for app state rather than many independent `createSignal` calls. Keep imports grouped by external packages, local styles, then local modules. Use camelCase for functions and variables, PascalCase for types, and UPPER_SNAKE_CASE for constants. The root Prettier config uses no semicolons and a `120` character print width; match the existing two-space indentation.

Treat object values in Solid stores as mutable, even when the source variable is named like a constant. Never initialize `createStore` state with a shared object instance that is also reused as a sentinel or reset value; create a fresh object for the store and freeze exported sentinels when practical. Remember that nested `setState` updates and `reconcile` can mutate the existing raw store object in place.

## Testing Guidelines

Tests are colocated with the code they cover and run with `bun test`; there is no separate `test` script in `package.json`. For changes, run `bun test`, `bun run typecheck`, and `bun run build` at minimum. Place focused tests near the feature or in a clearly named test directory, using names like `entry.session.test.ts`.

For state-transition regressions, assert against literal or freshly created expected values rather than the same sentinel object used by the implementation. When shared constants are involved, explicitly verify that transitions do not mutate them; otherwise implementation and expectation can be corrupted together and produce a false-positive test.

## Commit & Pull Request Guidelines

Recent commits use short, imperative summaries such as `Add drag support.` and `Make HISTORY_DIALOG_LIMIT looks right in Windows`. Keep subjects concise and scoped to the visible behavior. Pull requests should include a brief description, validation steps (`bun run typecheck`, `bun run build`), linked issues when applicable, and screenshots or recordings for UI changes.

## Configuration Notes

On `nexus_backend`, the browser uses the same-origin `/api/7777` bridge. Server-only code in `server/` discovers the paired agent through the authenticated OpenCode service. The standalone bridge reads `NEXUS_URL` and `NEXUS_MEMBER_TOKEN` from the local environment. Keep the token and service credentials out of the renderer and Git.

## Agent-Specific Instructions

Prioritize stability, simplicity, then performance. Do not restart the app or server process while debugging unless explicitly requested.

Prefer the in-app browser for live UI verification and reuse the app's open tab when available. If the connection times out, retry with a longer timeout before switching to another browser tool. Re-check the page after interactions.

When a UI status disagrees with the server response, inspect the network result and the in-memory store value separately before adding event handlers, retries, or polling. Reproduce the smallest local state transition and check for shared-reference mutation first.

`packages/7777` is a nested Git repository, and the parent monorepo ignores `packages/7777/`. Run `git status`, `git diff`, and related checks from `<repo-root>/packages/7777` when reviewing changes in this package; running them from the parent repo will not show the package changes.

For public-facing docs and reference configs, use placeholders such as `<repo-root>`, `<knowledge-base-folder>`, and `<optional-secondary-search-tool>` instead of personal home directories, private company names, internal network paths, credentials, or proprietary tool names.

## Intentional Product Constraints

Preserve these behaviors during parity work and refactoring unless the user explicitly changes the requirement.

- Leave `SET_DOCUMENT_TITLE` set to `false` by default so the **embedding host** controls its document title.
  Preserve each tab's agent identity, [welcome content](README.md#agent-welcome-content) and separate session,
  directory and draft storage keys.
- Keep **model manager access** configurable through `manageModels`. Deployments control
  [model defaults and visibility](docs/model-defaults.md) independently of that switch. Preserve the global
  fallback and scope per-session model and variant choices by server, directory, session and agent.
- Keep `HISTORY_DIALOG_LIMIT` at **nine dialogs** and preserve the header's `current/9` counter. Cursor reads
  may fetch older pages to fill the window, including after a revert, without expanding it.
- Keep `RECENT_SESSION_PAGE_SIZE` at **twelve sessions** per page. The picker paginates independently of the
  number of dialogs shown in a conversation.
- Preserve inline attachments, mention ranges, quotes and file comments when **restoring drafts**. Keep queue
  receipts in order. Queue Undo merges into the latest draft only after cancellation is confirmed.
  See [Composer History and Follow-ups](README.md#composer-history-and-follow-ups).
- Keep **requests and keyboard handling** scoped to their owners. Preserve child-session routing, in-progress
  answers, compact shortcuts and focus return. Leave other editors and the embedding host in control of their keys.
