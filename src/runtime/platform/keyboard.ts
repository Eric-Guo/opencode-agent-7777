export function usesMacShortcuts() {
  return typeof navigator === "object" && /(Mac|iPod|iPhone|iPad)/.test(navigator.platform)
}
