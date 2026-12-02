import {
  I18nProvider,
  pluralCategory,
  resolveTemplate,
  type UiI18nKey,
  type UiI18nParams,
  type UiI18nPluralKey,
} from "@opencode/ui/context/i18n"
import { dict as uiEn } from "@opencode/ui/i18n/en"
import { dict as uiZh } from "@opencode/ui/i18n/zh"
import { createEffect, createMemo, type ParentProps } from "solid-js"
import { createStore } from "solid-js/store"
import { storageGet, storageSet } from "@/runtime/persistence/storage"
import { dict as en } from "@/runtime/i18n/en"
import { dict as zh } from "@/runtime/i18n/zh"
import { LanguageContextProvider, useLanguage } from "./language-context"

export { useLanguage }

export type Locale = "en" | "zh"

export type TranslationKey = keyof typeof en | UiI18nKey
export type Dictionary = Record<TranslationKey, string> & Partial<Record<string, string>>
export type TranslationParams = UiI18nParams
type LocalPluralKey = keyof typeof en extends infer Key ? (Key extends `${infer Base}.other` ? Base : never) : never
type PluralKey = UiI18nPluralKey | LocalPluralKey

const STORAGE_KEY = "opencode.7777.language"
const LOCALES: readonly Locale[] = ["en", "zh"]
const INTL: Record<Locale, string> = {
  en: "en",
  zh: "zh-CN",
}
const LABEL_KEY: Record<Locale, TranslationKey> = {
  en: "language.en",
  zh: "language.zh",
}

function cookie(locale: Locale) {
  return `oc_locale=${encodeURIComponent(locale)}; Path=/; Max-Age=31536000; SameSite=Lax`
}

const base: Dictionary = { ...en, ...uiEn }
const dictionaries: Record<Locale, Dictionary> = {
  en: base,
  zh: { ...base, ...zh, ...uiZh },
}

export function isTranslationKey(key: string): key is TranslationKey {
  return Object.hasOwn(base, key)
}

function translate(locale: Locale, key: string, params?: TranslationParams) {
  const value = dictionaries[locale][key] ?? base[key] ?? key
  return resolveTemplate(value, params)
}

export function normalizeLocale(value: string | undefined | null): Locale {
  if (!value) return "en"
  const normalized = value.toLowerCase()
  if (normalized === "zh" || normalized === "zh-cn" || normalized === "zh-hans" || normalized.startsWith("zh-")) {
    return "zh"
  }
  return "en"
}

function detectLocale(): Locale {
  if (typeof navigator !== "object") return "en"

  const languages = navigator.languages?.length ? navigator.languages : [navigator.language]
  for (const language of languages) {
    if (!language) continue
    const normalized = language.toLowerCase()
    if (normalized.startsWith("zh")) return "zh"
    if (normalized.startsWith("en")) return "en"
  }

  return "en"
}

function readStoredLocale() {
  try {
    const raw = storageGet(STORAGE_KEY)
    if (!raw) return
    if (!raw.startsWith("{")) return normalizeLocale(raw)
    const parsed = JSON.parse(raw) as { locale?: string }
    return normalizeLocale(parsed.locale)
  } catch {
    return
  }
}

function currentLocale() {
  return readStoredLocale() ?? detectLocale()
}

export function loadLocaleDict(_locale: Locale) {
  return Promise.resolve()
}

export function translateSync(key: TranslationKey, params?: TranslationParams) {
  return translate(currentLocale(), key, params)
}

function createLanguage(props: { locale?: Locale }) {
  const [store, setStore] = createStore({
    locale: props.locale ?? currentLocale(),
  })

  const locale = createMemo<Locale>(() => normalizeLocale(store.locale))
  const intl = createMemo(() => INTL[locale()])
  const dict = createMemo(() => dictionaries[locale()])
  const t = (key: TranslationKey, params?: TranslationParams) => translate(locale(), key, params)
  const plural = (key: PluralKey, count: number, params?: TranslationParams) => {
    const lookup = `${key}.${pluralCategory(intl(), count)}`
    const other = `${key}.other` as const
    return resolveTemplate(dict()[lookup] ?? dict()[other] ?? base[other], { ...params, count })
  }

  createEffect(() => {
    const next = locale()
    storageSet(STORAGE_KEY, next)
    if (typeof document !== "object") return
    document.documentElement.lang = INTL[next]
    document.cookie = cookie(next)
  })

  return {
    locale,
    intl,
    locales: LOCALES,
    label(value: Locale) {
      return t(LABEL_KEY[value])
    },
    t,
    plural,
    setLocale(next: Locale) {
      setStore("locale", normalizeLocale(next))
    },
  }
}

export type Language = ReturnType<typeof createLanguage>

export function LanguageProvider(props: ParentProps<{ locale?: Locale }>) {
  const value = createLanguage(props)
  return <LanguageContextProvider value={value}>{props.children}</LanguageContextProvider>
}

export function UiI18nBridge(props: ParentProps) {
  const language = useLanguage()
  return (
    <I18nProvider
      value={{
        locale: language.intl,
        t: (key, params) => translate(language.locale(), key, params),
        plural: language.plural,
      }}
    >
      {props.children}
    </I18nProvider>
  )
}
