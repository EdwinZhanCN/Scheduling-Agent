import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarPlus, ChevronRight, X } from 'lucide-react'
import type { IcsPreview } from '../domain/ics'
import type { Result } from '../domain/contracts'
import { localDate, localTime } from '../domain/time'
import { Badge } from './ui/badge'
import { Button } from './ui/button'

const maxBytes = 5_000_000

/** Picks an .ics file, shows the server's parse for review, and imports only what the user keeps checked. */
export function IcsImport({
  busy,
  zone,
  onPreview,
  onImport,
  onError,
}: {
  busy: boolean
  zone: string
  onPreview: (content: string) => Promise<Result<IcsPreview>>
  /** `earliest` is the first selected start, so the calendar can show it. */
  onImport: (
    content: string,
    ids: string[],
    earliest: string,
  ) => Promise<boolean>
  onError: (code: string) => void
}) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<{
    name: string
    content: string
    preview: IcsPreview
  } | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!file) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFile(null)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [file])
  async function choose(picked: File | undefined) {
    if (!picked) return
    if (picked.size > maxBytes) return onError('ics_too_large')
    setLoading(true)
    try {
      const content = await picked.text()
      const result = await onPreview(content)
      if (!result.ok) return onError(result.code)
      setSelected(
        new Set(
          result.value.items
            .filter((item) => !item.duplicate)
            .map((item) => item.id),
        ),
      )
      setFile({ name: picked.name, content, preview: result.value })
    } catch {
      onError('unexpected_error')
    } finally {
      setLoading(false)
    }
  }
  const fresh = file?.preview.items.filter((item) => !item.duplicate) ?? []
  const duplicates = (file?.preview.items.length ?? 0) - fresh.length
  const skipped =
    file?.preview.skipped.reduce((total, item) => total + item.count, 0) ?? 0
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".ics,text/calendar"
        className="hidden"
        data-testid="ics-input"
        onChange={(event) => {
          void choose(event.currentTarget.files?.[0])
          event.currentTarget.value = ''
        }}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={busy || loading}
        aria-label={t('ics.import')}
        title={t('ics.import')}
        onClick={() => input.current?.click()}
      >
        <CalendarPlus className="size-4" />
        <span className="hidden 2xl:inline">
          {t(loading ? 'ics.reading' : 'ics.import')}
        </span>
      </Button>
      {file && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            className="absolute inset-0 bg-black/40"
            aria-label={t('ics.cancel')}
            onClick={() => setFile(null)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ics-title"
            className="relative flex max-h-[85dvh] w-full max-w-xl flex-col rounded-xl border bg-background shadow-lg"
          >
            <header className="flex items-start justify-between gap-3 border-b px-5 py-4">
              <div className="min-w-0">
                <h2 id="ics-title" className="text-base font-semibold">
                  {t('ics.title')}
                </h2>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {file.name}
                </p>
              </div>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('ics.cancel')}
                onClick={() => setFile(null)}
              >
                <X className="size-4" />
              </Button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-sm">
              <p className="text-muted-foreground">
                {t('ics.summary', {
                  found: fresh.length,
                  duplicates,
                  skipped,
                })}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('ics.hint', { zone })}
              </p>
              {fresh.length > 0 && (
                <div className="mt-4 flex items-center justify-between text-xs">
                  <span className="font-medium">
                    {t('ics.selected', {
                      count: selected.size,
                      total: fresh.length,
                    })}
                  </span>
                  <span className="flex gap-1">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        setSelected(new Set(fresh.map((item) => item.id)))
                      }
                    >
                      {t('ics.selectAll')}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setSelected(new Set())}
                    >
                      {t('ics.selectNone')}
                    </Button>
                  </span>
                </div>
              )}
              <ul className="mt-2 space-y-1">
                {file.preview.items.map((item) => (
                  <li key={item.id}>
                    <label
                      data-testid="ics-item"
                      className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted/60 has-disabled:cursor-default has-disabled:opacity-60"
                    >
                      <input
                        type="checkbox"
                        disabled={item.duplicate}
                        checked={!item.duplicate && selected.has(item.id)}
                        onChange={() => toggle(item.id)}
                      />
                      <span className="min-w-0 flex-1">
                        <strong className="block truncate font-medium">
                          {item.title}
                        </strong>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {localDate(item.start, zone)} ·{' '}
                          {localTime(item.start, zone)}–
                          {localTime(item.end, zone)}
                          {localDate(item.end, zone) !==
                            localDate(item.start, zone) &&
                            ` (${localDate(item.end, zone)})`}
                        </span>
                      </span>
                      {item.duplicate ? (
                        <Badge variant="secondary">{t('ics.duplicate')}</Badge>
                      ) : (
                        item.conflicts > 0 && (
                          <Badge variant="warning">
                            {t('ics.conflicts', { count: item.conflicts })}
                          </Badge>
                        )
                      )}
                    </label>
                  </li>
                ))}
              </ul>
              {!file.preview.items.length && (
                <p className="mt-4 rounded-lg border border-dashed p-4 text-center text-muted-foreground">
                  {t('ics.empty')}
                </p>
              )}
              {file.preview.skipped.length > 0 && (
                <details className="group/skipped mt-4 rounded-lg border text-xs">
                  <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 font-medium select-none">
                    <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-open/skipped:rotate-90" />
                    {t('ics.skippedTitle', { count: skipped })}
                  </summary>
                  <ul className="space-y-1 border-t px-3 py-2">
                    {file.preview.skipped.map((item) => (
                      <li
                        key={`${item.reason}-${item.title}`}
                        className="flex justify-between gap-3"
                      >
                        <span className="truncate">
                          {item.title}
                          {item.count > 1 && ` ×${item.count}`}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {t(`ics.reasons.${item.reason}`)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
            <footer className="flex justify-end gap-2 border-t px-5 py-3">
              <Button variant="ghost" onClick={() => setFile(null)}>
                {t('ics.cancel')}
              </Button>
              <Button
                disabled={busy || !selected.size}
                onClick={() => {
                  const chosen = fresh.filter((item) => selected.has(item.id))
                  void onImport(
                    file.content,
                    chosen.map((item) => item.selectionId),
                    chosen[0].start,
                  ).then((ok) => {
                    if (ok) setFile(null)
                  })
                }}
              >
                {t('ics.confirm', { count: selected.size })}
              </Button>
            </footer>
          </div>
        </div>
      )}
    </>
  )
}
