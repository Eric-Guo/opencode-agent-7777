/// <reference types="vite/client" />
import type { DesktopAPIWithFileApplications } from "@opencode/desktop-bridge/desktop-renderer"

interface ImportMetaEnv {
  readonly VITE_OPENCODE_7777_ACTIVATE_IN_ELECTRON_ONLY?: string
  readonly VITE_OPENCODE_SERVER_HOST?: string
  readonly VITE_OPENCODE_SERVER_PORT?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

type ElectronNative = {
  getPathForFile: (file: File) => string
}

declare global {
  interface Window {
    api?: DesktopAPIWithFileApplications
    electron?: ElectronNative
  }
}

export {}
