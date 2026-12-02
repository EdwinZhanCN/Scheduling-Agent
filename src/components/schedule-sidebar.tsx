import {
  CalendarDays,
  CalendarRange,
  Inbox,
  ListTodo,
  SlidersHorizontal,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '#/lib/utils'

export type WorkspaceTab = 'calendar' | 'tasks' | 'preferences'
export function ScheduleSidebar({
  tab,
  setTab,
  pendingCount,
  openAgent,
  modelConfigured,
}: {
  tab: WorkspaceTab
  setTab: (tab: WorkspaceTab) => void
  pendingCount: number
  openAgent: () => void
  modelConfigured: boolean
}) {
  const { t } = useTranslation()
  return (
    <aside
      className="flex h-full flex-col border-r border-border bg-muted/30 px-3 py-3"
      aria-label={t('sidebar.workspace')}
    >
      <div className="flex h-8 items-center gap-2 px-2">
        <div className="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground">
          <CalendarRange className="size-4" />
        </div>
        <p className="text-sm font-semibold tracking-tight">{t('app.title')}</p>
      </div>
      <nav className="mt-6 space-y-0.5">
        {(
          [
            ['calendar', CalendarDays],
            ['tasks', ListTodo],
            ['preferences', SlidersHorizontal],
          ] as const
        ).map(([key, Icon]) => (
          <button
            key={key}
            type="button"
            aria-current={tab === key ? 'page' : undefined}
            className={cn(
              'flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
              tab === key &&
                'bg-background font-medium text-foreground shadow-xs ring-1 ring-border',
            )}
            onClick={() => setTab(key)}
          >
            <Icon className="size-4 shrink-0" />
            <span className="truncate">{t(`app.${key}`)}</span>
          </button>
        ))}
      </nav>
      <button
        type="button"
        className={cn(
          'mt-5 flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors',
          pendingCount
            ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200'
            : 'bg-background text-muted-foreground hover:text-foreground',
        )}
        onClick={openAgent}
      >
        <span className="flex items-center gap-2">
          <Inbox className="size-4" />
          {t('sidebar.pendingProposals')}
        </span>
        <span className="tabular-nums font-medium">{pendingCount}</span>
      </button>
      <div className="mt-auto space-y-1.5 px-2 pb-1 text-[11px] text-muted-foreground">
        <p>{t('app.local')}</p>
        <p className="flex items-center gap-1.5">
          <span
            className={cn(
              'size-1.5 rounded-full',
              modelConfigured ? 'bg-emerald-500' : 'bg-amber-500',
            )}
          />
          {t(modelConfigured ? 'app.modelReady' : 'app.modelMissing')}
        </p>
      </div>
    </aside>
  )
}
