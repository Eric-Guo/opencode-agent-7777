import { $ } from "bun"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

// Rune's named operations use the OpenCode session API. Stage its matching application
// from this repository's main ancestor so a Nexus build never needs a sibling checkout.
const base = "31e3d419ca9abc25c75fea904a6fc311ae2f22c8"
const stage = mkdtempSync(join(import.meta.dir, "../.rune-"))
try {
  await $`git archive ${base} src tsconfig.json bunfig.toml | tar -x -C ${stage}`
  for (const path of [
    "src/rune.ts",
    "src/runtime/rune",
    "src/session/header/rune-jobs.tsx",
    "src/composer/stop-recovery.ts",
    "src/composer/attachments",
    "src/runtime/platform/file-picker.ts",
    "src/runtime/server/request-queue.ts",
  ]) {
    cpSync(path, join(stage, path), { recursive: true })
  }
  // The staged src/ sits one level deeper than the workspace's Tailwind sources.
  for (const file of ["index.css", "tailwind-sources.css"]) {
    const path = join(stage, "src", file)
    writeFileSync(path, readFileSync(path, "utf8").replaceAll('"../../', '"../../../'))
  }
  await $`tsc -p ${stage} --noEmit --emitDeclarationOnly false`
  if (process.argv.includes("--test")) {
    const tests = [
      "src/runtime/rune",
      "src/composer/submit.test.ts",
      "src/composer/retry.test.ts",
      "src/composer/catalog-compact.test.ts",
      "src/composer/attachments/preparation.test.ts",
      "src/composer/suggestions/machine.test.ts",
      "src/session/requests/sync-compact.test.ts",
      "src/runtime/server/request-queue.test.ts",
    ]
    await $`bun test ${tests}`.cwd(stage)
  } else {
    await $`bun --bun vite build --mode rune --outDir dist-rune`.env({
      ...process.env,
      RUNE_SOURCE: join(stage, "src"),
    })
  }
} finally {
  rmSync(stage, { recursive: true, force: true })
}
