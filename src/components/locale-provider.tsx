import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { DirectionProvider } from '#/components/ui/direction'
import {
  createTranslator,
  deLocalizePath,
  directionFor,
  extractLocaleFromPath,
  localeTag,
  localizePath,
  LOCALE_COOKIE,
} from '#/lib/i18n/core'
import type { Locale } from '#/lib/i18n/core'
import { formatBytes, formatDate, formatToman } from '#/lib/format'

function createLocaleValue(locale: Locale) {
  return {
    locale,
    direction: directionFor(locale),
    numberLocale: localeTag(locale),
    t: createTranslator(locale),
    formatBytes: (value: number | null | undefined) =>
      formatBytes(value, locale),
    formatDate: (value: string | Date | null | undefined) =>
      formatDate(value, locale),
    formatToman: (value: number | null | undefined) =>
      formatToman(value, locale),
    formatNumber: (value: number) => value.toLocaleString(localeTag(locale)),
  }
}
const LocaleContext = createContext({
  ...createLocaleValue('fa'),
  setLocale: (_locale: Locale) => {},
})

function persistLocaleCookie(next: Locale) {
  if (typeof document === 'undefined') return
  document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`
}

export function LocaleProvider({
  initialLocale = 'fa',
  children,
}: {
  initialLocale?: Locale
  children: ReactNode
}) {
  const [locale, setLocaleState] = useState(initialLocale)
  useEffect(() => {
    setLocaleState(initialLocale)
  }, [initialLocale])

  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = directionFor(locale)
    const fromUrl = extractLocaleFromPath(location.pathname)
    if (fromUrl) {
      persistLocaleCookie(fromUrl)
    }
    const t = createTranslator(locale)
    const cleanPath = deLocalizePath(location.pathname)
    document.title = cleanPath.startsWith('/s/')
      ? t('وضعیت اشتراک | مرزگاه')
      : t('مرزگاه | Marzgah')
  }, [locale])

  useEffect(() => {
    const onPopState = () => {
      const fromPath = extractLocaleFromPath(location.pathname) ?? 'fa'
      if (fromPath !== locale) {
        persistLocaleCookie(fromPath)
        setLocaleState(fromPath)
      }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [locale])

  const value = useMemo(
    () => ({
      ...createLocaleValue(locale),
      setLocale(next: Locale) {
        persistLocaleCookie(next)
        document.documentElement.lang = next
        document.documentElement.dir = directionFor(next)

        if (typeof window !== 'undefined') {
          const nextPath = localizePath(location.pathname, next)
          const target = `${nextPath}${location.search}${location.hash}`
          const current = `${location.pathname}${location.search}${location.hash}`
          if (target !== current) {
            window.history.replaceState(window.history.state, '', target)
          }
        }

        setLocaleState(next)
      },
    }),
    [locale],
  )
  return (
    <LocaleContext value={value}>
      <DirectionProvider direction={value.direction}>
        {children}
      </DirectionProvider>
    </LocaleContext>
  )
}

export function useI18n() {
  return useContext(LocaleContext)
}
