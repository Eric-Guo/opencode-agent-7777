import { discover } from "@opencode/client/service"
import { middleware } from "./server/middleware"
import tailwindcss from "@tailwindcss/vite"
import { readFileSync } from "node:fs"
import { defineConfig, loadEnv, type Connect, type Plugin } from "vite"
import solidPlugin from "vite-plugin-solid"
import { fileURLToPath } from "node:url"

const theme = fileURLToPath(new URL("./public/oc-theme-preload.js", import.meta.url))
const loopback = { host: "localhost", port: 4779, strictPort: true, cors: false }

function nexusPlugin(): Plugin {
  let env: Record<string, string> = {}
  const serve = (server: { middlewares: Connect.Server }) => {
    server.middlewares.use(
      middleware(() => ({
        token: env.NEXUS_MEMBER_TOKEN,
        native: env.NEXUS_URL
          ? {
              origin: new URL(env.NEXUS_URL).origin,
              connection: async () => {
                const service = await discover({ file: env.OPENCODE_SERVICE_FILE })
                if (!service?.auth) throw new Error("Start the paired OpenCode service.")
                return { url: service.url, password: service.auth.password }
              },
            }
          : undefined,
      })),
    )
  }

  return {
    name: "nexus-bridge",
    apply: (_, env) => env.mode !== "rune",
    configResolved(config) {
      env = loadEnv(config.mode, config.envDir, ["NEXUS_MEMBER_TOKEN", "NEXUS_URL", "OPENCODE_SERVICE_FILE"])
    },
    configureServer: serve,
    configurePreviewServer: serve,
  }
}

export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  optimizeDeps: {
    entries: ["index.html", "component-tests/*.html", "../{ui,thape-web/session-ui}/src/**/*.worker.ts"],
    include: ["@xterm/xterm"],
  },
  worker: {
    format: "es",
  },
  plugins: [
    nexusPlugin(),
    {
      name: "opencode-7777:rune",
      apply: (_, env) => env.mode === "rune",
      config() {
        const source = process.env.RUNE_SOURCE
        if (!source) throw new Error("Use bun run build:rune to stage the managed application")
        return { build: { sourcemap: false }, resolve: { alias: { "@": source } } }
      },
      transformIndexHtml: {
        order: "pre",
        handler: (html) => html.replace("/src/entry.tsx", "@/rune.ts"),
      },
    },
    {
      name: "opencode-7777:theme-preload",
      apply: (_, env) => env.mode !== "rune",
      transformIndexHtml(html) {
        return html.replace(
          /<script id="oc-theme-preload-script" src="(?:\/|\.\/)oc-theme-preload\.js"><\/script>/,
          `<script id="oc-theme-preload-script">${readFileSync(theme, "utf8")}</script>`,
        )
      },
    },
    tailwindcss(),
    solidPlugin(),
  ],
  server: loopback,
  preview: loopback,
  build: {
    target: "esnext",
    sourcemap: true,
  },
})
