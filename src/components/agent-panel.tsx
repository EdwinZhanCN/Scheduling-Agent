import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  ArrowUp,
  CalendarClock,
  CalendarPlus,
  CalendarX,
  ChevronRight,
  CircleAlert,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import { Button } from './ui/button'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from './ui/input-group'
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from './ai-elements/conversation'
import { Message, MessageContent } from './ai-elements/message'
import { Shimmer } from './ai-elements/shimmer'
import { Suggestion, Suggestions } from './ai-elements/suggestion'
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from './ai-elements/tool'
import { cn } from '#/lib/utils'
import type {
  AgentStep,
  Evidence,
  Message as ChatMessage,
  Proposal,
  Snapshot,
} from '../domain/contracts'

// Markdown rendering loads after the calendar; plain text shows meanwhile.
const LazyResponse = lazy(() =>
  import('./ai-elements/message-response').then((module) => ({
    default: module.MessageResponse,
  })),
)
function MessageResponse({
  children,
  className,
  streaming = false,
}: {
  children: string
  className?: string
  streaming?: boolean
}) {
  return (
    <Suspense
      fallback={
        <p className={cn('whitespace-pre-wrap', className)}>{children}</p>
      }
    >
      <LazyResponse
        className={className}
        isAnimating={streaming}
        mode={streaming ? 'streaming' : 'static'}
      >
        {children}
      </LazyResponse>
    </Suspense>
  )
}

/** The in-flight request, rendered from streamed events until the final snapshot arrives. */
export type LiveRun = { userText: string; text: string; steps: AgentStep[] }

export function EvidenceList({
  supporting,
  excluded,
  open = false,
}: {
  supporting: Evidence[]
  excluded: Evidence[]
  open?: boolean
}) {
  const { t } = useTranslation()
  return (
    <details
      className="group/evidence text-xs text-muted-foreground"
      open={open}
    >
      <summary className="flex cursor-pointer list-none items-center gap-1 select-none hover:text-foreground">
        <ChevronRight className="size-3.5 transition-transform group-open/evidence:rotate-90" />
        {t('app.supporting')} ({supporting.length}) · {t('app.excluded')} (
        {excluded.length})
      </summary>
      <div className="mt-2 space-y-1.5">
        {!supporting.length && <p>{t('app.noSources')}</p>}
        {[...supporting, ...excluded].map((source, index) => (
          <div
            key={source.id}
            className={cn(
              'rounded-md border-l-2 bg-muted/40 px-2.5 py-1.5',
              index < supporting.length
                ? 'border-emerald-500'
                : 'border-border opacity-80',
            )}
          >
            <p className="text-foreground">{source.text}</p>
            <p className="mt-0.5">
              {t(`reasons.${source.reason}`)} · {source.id.slice(0, 8)}
            </p>
          </div>
        ))}
      </div>
    </details>
  )
}

const operationIcon = {
  create: CalendarPlus,
  move: CalendarClock,
  delete: CalendarX,
}
const statusStyle: Record<Proposal['status'], string> = {
  pending:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200',
  approved:
    'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200',
  rejected: 'border-border bg-muted text-muted-foreground',
  invalidated:
    'border-red-300 bg-red-50 text-red-900 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200',
}

function ProposalCard({
  proposal: p,
  state,
  busy,
  onResolve,
}: {
  proposal: Proposal
  state: Snapshot
  busy: boolean
  onResolve: (id: string, decision: 'approve' | 'reject') => Promise<boolean>
}) {
  const { t } = useTranslation()
  const day = (value: string) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone: p.timezone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(new Date(value))
  const time = (value: string) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone: p.timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(value))
  const before =
    p.before ||
    (p.status === 'pending'
      ? state.events.find((event) => event.id === p.eventId)
      : null)
  const Icon = operationIcon[p.operation]
  const chips = p.constraints
    ? [
        p.constraints.date,
        t('app.minutes', { count: p.constraints.durationMinutes }),
        p.constraints.earliestStart &&
          `${t('app.earliest')} ${p.constraints.earliestStart}`,
        p.constraints.latestEnd &&
          `${t('app.deadline')} ${p.constraints.latestEnd}`,
        p.constraints.exactStart &&
          `${t('app.exact')} ${p.constraints.exactStart}`,
      ].filter(Boolean)
    : []
  return (
    <article
      data-testid="proposal"
      data-status={p.status}
      className={cn(
        'w-full overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xs',
        p.status === 'pending' && 'ring-1 ring-amber-300/70',
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b bg-muted/30 px-3.5 py-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Icon className="size-3.5" />
          {t(`app.${p.operation}`)}
        </span>
        <span
          className={cn(
            'rounded-full border px-2 py-0.5 text-[11px] font-medium',
            statusStyle[p.status],
          )}
        >
          {t(`app.${p.status}`)}
        </span>
      </div>
      <div className="space-y-3 p-3.5">
        <div>
          <h3 className="text-sm font-semibold leading-snug">{p.title}</h3>
          {before && p.operation === 'move' && (
            <p className="mt-1 text-xs text-muted-foreground line-through">
              {t('app.before')}: {day(before.start)} · {time(before.start)}–
              {time(before.end)}
            </p>
          )}
          <p
            className={cn(
              'mt-1 text-[15px] font-semibold tabular-nums tracking-tight',
              p.operation === 'delete' && 'text-red-700 line-through',
            )}
          >
            {day(p.start)} · {time(p.start)}–{time(p.end)}
          </p>
          <p className="text-[11px] text-muted-foreground">{p.timezone}</p>
        </div>
        {chips.length > 0 && (
          <div
            aria-label={t('app.constraints')}
            className="flex flex-wrap gap-1.5"
          >
            {chips.map((chip) => (
              <span
                key={chip as string}
                className="rounded-md border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground tabular-nums"
              >
                {chip}
              </span>
            ))}
          </div>
        )}
        <EvidenceList supporting={p.supporting} excluded={p.excluded} />
        {p.issues.map((code) => (
          <p
            key={code}
            role="alert"
            className="flex items-start gap-1.5 rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-800 dark:bg-red-500/10 dark:text-red-200"
          >
            <CircleAlert className="mt-px size-3.5 shrink-0" />
            {t(`errors.${code}`)}
          </p>
        ))}
        {p.status === 'pending' && (
          <>
            {p.operation !== 'delete' && (
              <p className="flex items-start gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="mt-px size-3.5 shrink-0" />
                {t('app.checksPassed')}
              </p>
            )}
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t('app.reviewHint')}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void onResolve(p.id, 'reject')}
              >
                {t('app.reject')}
              </Button>
              <Button
                type="button"
                size="sm"
                className="flex-1"
                disabled={busy}
                onClick={() => void onResolve(p.id, 'approve')}
              >
                {t('app.approve')}
              </Button>
            </div>
          </>
        )}
      </div>
    </article>
  )
}

function stepSubtitle(step: AgentStep, t: TFunction) {
  const input = step.input
  if (step.tool === 'find_free_time') {
    const windows = step.output?.windows
    return Array.isArray(windows)
      ? t('agent.openWindows', { date: input.date, count: windows.length })
      : String(input.date ?? '')
  }
  if (step.tool === 'read_preferences') return String(input.date ?? '')
  return [
    typeof input.intent === 'string' ? t(`agent.intents.${input.intent}`) : '',
    typeof input.title === 'string' ? input.title : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

function AgentSteps({ steps }: { steps: AgentStep[] }) {
  const { t } = useTranslation()
  if (!steps.length) return null
  return (
    <div aria-label={t('agent.steps')} className="w-full space-y-1.5">
      {steps.map((step) => (
        <Tool key={step.id}>
          <ToolHeader
            type="dynamic-tool"
            toolName={step.tool}
            state={step.state}
            title={t(`agent.tools.${step.tool}`)}
            subtitle={stepSubtitle(step, t)}
          />
          <ToolContent className="space-y-3 border-t p-3">
            <ToolInput input={step.input} />
            <ToolOutput output={step.output} errorText={step.error} />
          </ToolContent>
        </Tool>
      ))}
    </div>
  )
}

function AssistantMessage({
  message,
  state,
  busy,
  onResolve,
}: {
  message: ChatMessage
  state: Snapshot
  busy: boolean
  onResolve: (id: string, decision: 'approve' | 'reject') => Promise<boolean>
}) {
  const { t } = useTranslation()
  const proposal = state.proposals.find((p) => p.id === message.proposalId)
  const isError = message.kind === 'error'
  const badges = message.codes.filter((code) => /^(complexity|tag)_/.test(code))
  const notes = message.codes.filter((code) => !badges.includes(code))
  return (
    <Message from="assistant">
      <MessageContent className="w-full gap-3">
        <AgentSteps steps={message.steps ?? []} />
        {message.text && (
          <MessageResponse className="text-sm leading-relaxed">
            {message.text}
          </MessageResponse>
        )}
        {notes.map((code) => (
          <p
            key={code}
            role={isError ? 'alert' : undefined}
            className={cn(
              'flex items-start gap-1.5 text-sm leading-relaxed',
              isError
                ? 'rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200'
                : 'text-muted-foreground',
            )}
          >
            {isError && <CircleAlert className="mt-0.5 size-4 shrink-0" />}
            {t(`errors.${code}`)}
          </p>
        ))}
        {badges.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {badges.map((code) => (
              <span
                key={code}
                className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-secondary-foreground"
              >
                {t(`errors.${code}`)}
              </span>
            ))}
          </div>
        )}
        {message.evidence && <EvidenceList {...message.evidence} open />}
        {proposal && (
          <ProposalCard
            proposal={proposal}
            state={state}
            busy={busy}
            onResolve={onResolve}
          />
        )}
      </MessageContent>
    </Message>
  )
}

export function AgentPanel({
  state,
  busy,
  live = null,
  onSend,
  onResolve,
  selectedTaskId,
  clearTask,
  prompt,
  draft,
  setDraft,
  onPromptApplied,
}: {
  state: Snapshot
  busy: boolean
  live?: LiveRun | null
  onSend: (text: string, continueContext: boolean) => Promise<boolean>
  onResolve: (id: string, decision: 'approve' | 'reject') => Promise<boolean>
  selectedTaskId: string | null
  clearTask: () => void
  prompt: { text: string; sequence: number } | null
  draft: string
  setDraft: Dispatch<SetStateAction<string>>
  onPromptApplied: () => void
}) {
  const { t } = useTranslation()
  const [continueContext, setContinueContext] = useState(true)
  const input = useRef<HTMLTextAreaElement>(null)
  const task = state.tasks.find((item) => item.id === selectedTaskId)
  const pendingCount = state.proposals.filter(
    (p) => p.status === 'pending',
  ).length
  useEffect(() => {
    setContinueContext(true)
  }, [state.messages.length])
  useEffect(() => {
    if (prompt) {
      setDraft(prompt.text)
      setContinueContext(false)
      input.current?.focus()
      onPromptApplied()
    }
  }, [prompt, setDraft, onPromptApplied])
  async function submit(text = draft) {
    const submitted = text
    if (
      submitted.trim() &&
      !busy &&
      (await onSend(submitted.trim(), continueContext))
    )
      setDraft((current) => (current === submitted ? '' : current))
  }
  const orphanProposals = state.proposals.filter(
    (proposal) =>
      proposal.status === 'pending' &&
      !state.messages.some((message) => message.proposalId === proposal.id),
  )
  const empty = !state.messages.length && !live
  const canSend = !busy && Boolean(draft.trim()) && state.modelConfigured
  return (
    <aside
      className="agent-panel flex h-full min-h-0 flex-col border-l border-border bg-background"
      aria-label={t('agent.title')}
    >
      <header className="flex min-h-14 items-center gap-3 border-b border-border px-4 py-2">
        <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
          <Sparkles className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{t('agent.title')}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {t('agent.subtitle')}
          </p>
        </div>
        {pendingCount > 0 && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
            {t('app.proposalCount', { count: pendingCount })}
          </span>
        )}
      </header>
      <Conversation className="min-h-0" aria-busy={busy}>
        <ConversationContent className="gap-6 px-4 py-5">
          {empty ? (
            <ConversationEmptyState className="h-auto min-h-[60%] gap-5">
              <div className="grid size-11 place-items-center rounded-xl border bg-muted/40 text-muted-foreground">
                <CalendarPlus className="size-5" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold">
                  {t('agent.emptyTitle')}
                </h3>
                <p className="mx-auto max-w-72 text-xs leading-relaxed text-muted-foreground">
                  {t('agent.emptyDescription')}
                </p>
              </div>
              <Suggestions className="flex-col items-stretch whitespace-normal">
                {(['suggestion1', 'suggestion2', 'suggestion3'] as const).map(
                  (key) => (
                    <Suggestion
                      key={key}
                      suggestion={t(`agent.${key}`)}
                      disabled={busy || !state.modelConfigured}
                      className="h-auto justify-start whitespace-normal rounded-lg py-2 text-left text-xs font-normal"
                      onClick={(text) => {
                        setDraft(text)
                        input.current?.focus()
                      }}
                    />
                  ),
                )}
              </Suggestions>
            </ConversationEmptyState>
          ) : (
            state.messages.map((message) =>
              message.role === 'user' ? (
                <Message key={message.id} from="user">
                  <MessageContent className="whitespace-pre-wrap break-words">
                    {message.text}
                  </MessageContent>
                </Message>
              ) : (
                <AssistantMessage
                  key={message.id}
                  message={message}
                  state={state}
                  busy={busy}
                  onResolve={onResolve}
                />
              ),
            )
          )}
          {live && (
            <>
              <Message from="user">
                <MessageContent className="whitespace-pre-wrap break-words">
                  {live.userText}
                </MessageContent>
              </Message>
              <Message from="assistant" role="status">
                <MessageContent className="w-full gap-3">
                  <AgentSteps steps={live.steps} />
                  {live.text ? (
                    <MessageResponse
                      className="text-sm leading-relaxed"
                      streaming
                    >
                      {live.text}
                    </MessageResponse>
                  ) : (
                    <Shimmer className="text-sm">{t('agent.thinking')}</Shimmer>
                  )}
                </MessageContent>
              </Message>
            </>
          )}
          {orphanProposals.map((proposal) => (
            <ProposalCard
              key={proposal.id}
              proposal={proposal}
              state={state}
              busy={busy}
              onResolve={onResolve}
            />
          ))}
        </ConversationContent>
        <ConversationScrollButton aria-label={t('agent.scrollToBottom')} />
      </Conversation>
      <form
        className="space-y-2 border-t border-border bg-background p-3"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        {task && (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-muted px-2.5 py-1.5 text-xs">
            <span className="truncate">
              {t('app.selectedTask', { title: task.title })}
            </span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              onClick={clearTask}
              aria-label={t('app.clearTask')}
            >
              <X />
            </Button>
          </div>
        )}
        {state.messages.at(-1)?.kind === 'clarify' && !live && (
          <label className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
            <input
              type="checkbox"
              className="accent-primary"
              checked={continueContext}
              onChange={(e) => setContinueContext(e.target.checked)}
            />
            {t('app.continueRequest')}
          </label>
        )}
        <InputGroup className="rounded-xl bg-background shadow-xs">
          <InputGroupTextarea
            ref={input}
            aria-label={t('agent.promptPlaceholder')}
            placeholder={t('agent.promptPlaceholder')}
            value={draft}
            maxLength={6000}
            onChange={(e) => setDraft(e.target.value)}
            className="field-sizing-content max-h-48 min-h-16 text-sm"
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault()
                void submit()
              }
            }}
          />
          <InputGroupAddon align="block-end" className="justify-between">
            <span className="text-[11px] text-muted-foreground">
              {t('agent.shortcutHint')}
            </span>
            <InputGroupButton
              type="submit"
              size="icon-sm"
              variant="default"
              className="rounded-lg"
              aria-label={t('agent.send')}
              disabled={!canSend}
            >
              {busy ? <Loader2 className="animate-spin" /> : <ArrowUp />}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        <p className="px-1 text-[11px] text-muted-foreground">
          {t('app.agentNotice')}
        </p>
      </form>
    </aside>
  )
}
