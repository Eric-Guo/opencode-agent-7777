import { afterEach, expect, test } from "bun:test"
import tailwindcss from "@tailwindcss/vite"
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { build, normalizePath, type Manifest } from "vite"

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

test("standalone Tailwind scans compact and shared component sources", async () => {
  const root = resolve(import.meta.dir, "..")
  let files: string[] = []
  await build({
    configFile: false,
    root,
    logLevel: "silent",
    plugins: [
      tailwindcss({ optimize: false }),
      {
        name: "record-stylesheet-inputs",
        generateBundle() {
          // Tailwind registers its scanned files alongside globs for future additions.
          files = this.getWatchFiles()
            .filter((file) => !file.includes("*"))
            .map(normalizePath)
        },
      },
    ],
    build: { write: false, cssMinify: false, rollupOptions: { input: join(root, "src/index.css") } },
  })
  for (const source of ["src", "../ui/src", "../thape-web/session-ui/src", "../thape-web/gui-plugins/src"]) {
    const prefix = normalizePath(resolve(root, source)) + "/"
    expect(files.some((file) => file.startsWith(prefix) && file.endsWith(".tsx"))).toBe(true)
  }
  for (const host of ["thape-web/app", "desktop-electron", "thape-web/lab"]) {
    const prefix = normalizePath(resolve(root, "..", host)) + "/"
    expect(files.filter((file) => file.startsWith(prefix))).toEqual([])
  }
}, 30_000)

async function fixture(builder: string, conflict = false) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "shared-renderers-test-")))
  directories.push(directory)

  const root = join(directory, builder)
  await mkdir(root, { recursive: true })
  if (builder === "nexus-ui")
    await Bun.write(
      join(root, "public/oc-theme-preload.js"),
      Bun.file(new URL("../public/oc-theme-preload.js", import.meta.url)),
    )
  await Promise.all([
    Bun.write(join(root, "scripts/build-shared.ts"), Bun.file(new URL("./build-shared.ts", import.meta.url))),
    symlink(new URL("../server", import.meta.url), join(root, "server")),
    Bun.write(join(root, "vite.config.ts"), Bun.file(new URL("../vite.config.ts", import.meta.url))),
    Bun.write(
      join(root, "src/tailwind-sources.css"),
      Bun.file(new URL("../src/tailwind-sources.css", import.meta.url)),
    ),
    Bun.write(join(directory, "thape-web/app/src/host.html"), '<div class="w-[811px]"></div>'),
    Bun.write(join(directory, "thape-web/app/index.html"), '<div class="w-[817px]"></div>'),
    Bun.write(join(directory, "desktop-electron/src/renderer/host.html"), '<div class="w-[812px]"></div>'),
    Bun.write(join(directory, "thape-web/lab/host.html"), '<div class="w-[813px]"></div>'),
    Bun.write(join(directory, "thape-web/session-ui/card.html"), '<div class="w-[814px]"></div>'),
    Bun.write(
      join(directory, "theme.css"),
      [
        '@import "tailwindcss/utilities.css" source(none);',
        ...["thape-web/session-ui", "thape-web/app/src", "thape-web/app/index.html", "desktop-electron/src/renderer", "thape-web/lab"].map(
          (path) => `@source "./${path}";`,
        ),
      ].join("\n"),
    ),
    symlink(
      await realpath(new URL("../node_modules", import.meta.url)),
      join(directory, "node_modules"),
      process.platform === "win32" ? "junction" : "dir",
    ),
    ...["7777", "plm-meeting"].map(async (name) => {
      await Bun.write(join(directory, name, "package.json"), '{"type":"module"}')
      await Promise.all([
        Bun.write(
          join(directory, name, "index.html"),
          '<!doctype html><html><head><link rel="icon" href="/favicon.svg"><script id="oc-theme-preload-script" src="/oc-theme-preload.js"></script></head><body><script type="module" src="/src/entry.tsx"></script></body></html>',
        ),
        Bun.write(
          join(directory, name, "src/entry.tsx"),
          'import "@/index.css"; import { createSignal } from "solid-js"; import { label } from "@/label"; document.body.textContent = label + createSignal(0)[0](); document.body.onclick = async () => { document.title = (await import("./lazy")).label }',
        ),
        Bun.write(join(directory, name, "src/view.html"), `<div class="w-[${name === "7777" ? 815 : 816}px]"></div>`),
        Bun.write(
          join(directory, name, "src/index.css"),
          [
            '@import "../../theme.css";',
            ...(name === builder ? ['@import "./tailwind-sources.css";'] : []),
            '@source "./";',
          ].join("\n"),
        ),
        Bun.write(join(directory, name, "src/label.ts"), `export const label = "${name} renderer"`),
        Bun.write(join(directory, name, "src/lazy.ts"), `export const label = "${name} lazy"`),
        Bun.write(join(directory, name, "public/oc-theme-preload.js"), `document.title = "${name} theme"`),
        Bun.write(join(directory, name, "public/favicon.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>'),
        Bun.write(join(directory, name, "public/assets/shared.txt"), conflict ? name : "shared asset"),
        Bun.write(join(directory, name, "dist/index.html"), `${name} standalone`),
      ])
    }),
    Bun.write(join(root, "dist-shared/previous.txt"), "previous build"),
  ])

  const child = Bun.spawn([process.execPath, "scripts/build-shared.ts"], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])

  return { directory, code, log: stdout + stderr, output: join(root, "dist-shared") }
}

test.each(["plm-meeting", "nexus-ui"])(
  "%s builds both entries with isolated styles and root assets",
  async (builder) => {
    const result = await fixture(builder)
    expect(result.code, result.log).toBe(0)

    const manifest: Manifest = await Bun.file(join(result.output, ".vite/manifest.json")).json()
    const entries = [manifest["sigma-agents/7777.html"]!, manifest["sigma-agents/plm-meeting.html"]!]
    const shared = entries[0]!.imports?.filter((name) => entries[1]!.imports?.includes(name))
    expect(shared?.length).toBeGreaterThan(0)
    expect(entries[0]!.file).not.toBe(entries[1]!.file)

    for (const name of ["7777", "plm-meeting"]) {
      const entry = manifest[`sigma-agents/${name}.html`]!
      const html = await Bun.file(join(result.output, "sigma-agents", `${name}.html`)).text()
      expect(entry.file).toStartWith("assets/")
      expect(html).toContain(`../${entry.file}`)
      expect(html).toContain('href="../favicon.svg"')
      expect(html).toContain(`${name} theme`)
      for (const dependency of shared!) {
        expect(html).toContain(`../${manifest[dependency]!.file}`)
        expect(await Bun.file(join(result.output, manifest[dependency]!.file)).exists()).toBe(true)
      }
      expect(await Bun.file(join(result.output, entry.file)).text()).toContain(`${name} renderer`)
      const styles = await Promise.all(entry.css!.map((file) => Bun.file(join(result.output, file)).text()))
      const css = styles.join("\n")
      expect(css).toContain("814px")
      expect(css).toContain(name === "7777" ? "815px" : "816px")
      expect(css).not.toContain(name === "7777" ? "816px" : "815px")
      expect(css).not.toMatch(/81[1237]px/)
      expect(entry.dynamicImports).toHaveLength(1)
      expect(await Bun.file(join(result.output, manifest[entry.dynamicImports![0]!]!.file)).text()).toContain(
        `${name} lazy`,
      )
      expect(await Bun.file(join(result.directory, name, "dist/index.html")).text()).toBe(`${name} standalone`)
    }

    expect(await Bun.file(join(result.output, "assets/shared.txt")).text()).toBe("shared asset")
    expect(await Bun.file(join(result.output, "previous.txt")).exists()).toBe(false)
  },
  30000,
)

test("rejects conflicting public assets before replacing the shared output", async () => {
  const result = await fixture("plm-meeting", true)
  expect(result.code).not.toBe(0)
  expect(result.log).toContain("Conflicting shared public asset: assets/shared.txt")
  expect(await Bun.file(join(result.output, "previous.txt")).text()).toBe("previous build")
}, 30000)
