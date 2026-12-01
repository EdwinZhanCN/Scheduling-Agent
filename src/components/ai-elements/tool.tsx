'use client'

import { Badge } from '#/components/ui/badge'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { cn } from '#/lib/utils'
import type { DynamicToolUIPart, ToolUIPart } from 'ai'
import {
  CheckCircleIcon,
  ChevronDownIcon,
  CircleIcon,
  ClockIcon,
  WrenchIcon,
  XCircleIcon,
} from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { isValidElement } from 'react'
import { useTranslation } from 'react-i18next'

/** Small JSON payloads only; avoids shipping a syntax highlighter for tool arguments. */
const JsonBlock = ({ value }: { value: unknown }) => (
  <pre className="max-h-56 overflow-auto p-3 font-mono text-[11px] leading-relaxed">
    {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
  </pre>
)

export type ToolProps = ComponentProps<typeof Collapsible>

export const Tool = ({ className, ...props }: ToolProps) => (
  <Collapsible
    className={cn(
      'group not-prose w-full rounded-lg border bg-card',
      className,
    )}
    {...props}
  />
)

export type ToolPart = ToolUIPart | DynamicToolUIPart

export type ToolHeaderProps = {
  title?: string
  subtitle?: string
  className?: string
} & (
  | { type: ToolUIPart['type']; state: ToolUIPart['state']; toolName?: never }
  | {
      type: DynamicToolUIPart['type']
      state: DynamicToolUIPart['state']
      toolName: string
    }
)

const statusIcons: Record<ToolPart['state'], ReactNode> = {
  'approval-requested': <ClockIcon className="size-3.5 text-amber-600" />,
  'approval-responded': <CheckCircleIcon className="size-3.5 text-blue-600" />,
  'input-available': <ClockIcon className="size-3.5 animate-pulse" />,
  'input-streaming': <CircleIcon className="size-3.5 animate-pulse" />,
  'output-available': <CheckCircleIcon className="size-3.5 text-emerald-600" />,
  'output-denied': <XCircleIcon className="size-3.5 text-orange-600" />,
  'output-error': <XCircleIcon className="size-3.5 text-red-600" />,
}

export const ToolStatusBadge = ({ status }: { status: ToolPart['state'] }) => {
  const { t } = useTranslation()
  return (
    <Badge className="gap-1 rounded-full text-[11px]" variant="secondary">
      {statusIcons[status]}
      {t(`agent.toolStatus.${status}`)}
    </Badge>
  )
}

export const ToolHeader = ({
  className,
  title,
  subtitle,
  type,
  state,
  toolName,
  ...props
}: ToolHeaderProps) => {
  const derivedName =
    type === 'dynamic-tool' ? toolName : type.split('-').slice(1).join('-')

  return (
    <CollapsibleTrigger
      className={cn(
        'flex w-full items-center justify-between gap-3 px-3 py-2 text-left',
        className,
      )}
      {...props}
    >
      <div className="flex min-w-0 items-center gap-2">
        <WrenchIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-medium text-xs">
          {title ?? derivedName}
        </span>
        {subtitle && (
          <span className="truncate text-muted-foreground text-xs">
            {subtitle}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <ToolStatusBadge status={state} />
        <ChevronDownIcon className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
      </div>
    </CollapsibleTrigger>
  )
}

export type ToolContentProps = ComponentProps<typeof CollapsibleContent>

export const ToolContent = ({ className, ...props }: ToolContentProps) => (
  <CollapsibleContent
    className={cn(
      'data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-2 data-[state=open]:slide-in-from-top-2 space-y-4 p-4 text-popover-foreground outline-none data-[state=closed]:animate-out data-[state=open]:animate-in',
      className,
    )}
    {...props}
  />
)

export type ToolInputProps = ComponentProps<'div'> & {
  input: ToolPart['input']
}

export const ToolInput = ({ className, input, ...props }: ToolInputProps) => {
  const { t } = useTranslation()
  return (
    <div className={cn('space-y-2 overflow-hidden', className)} {...props}>
      <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
        {t('agent.parameters')}
      </h4>
      <div className="rounded-md bg-muted/50">
        <JsonBlock value={input} />
      </div>
    </div>
  )
}

export type ToolOutputProps = ComponentProps<'div'> & {
  output: ToolPart['output']
  errorText: ToolPart['errorText']
}

export const ToolOutput = ({
  className,
  output,
  errorText,
  ...props
}: ToolOutputProps) => {
  const { t } = useTranslation()
  if (!(output || errorText)) {
    return null
  }

  let Output = <div>{output as ReactNode}</div>

  if (typeof output === 'object' && !isValidElement(output)) {
    Output = <JsonBlock value={output} />
  } else if (typeof output === 'string') {
    Output = <JsonBlock value={output} />
  }

  return (
    <div className={cn('space-y-2', className)} {...props}>
      <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
        {errorText ? t('agent.error') : t('agent.result')}
      </h4>
      <div
        className={cn(
          'overflow-x-auto rounded-md text-xs [&_table]:w-full',
          errorText
            ? 'bg-destructive/10 text-destructive'
            : 'bg-muted/50 text-foreground',
        )}
      >
        {errorText && <div className="p-3">{errorText}</div>}
        {Output}
      </div>
    </div>
  )
}
