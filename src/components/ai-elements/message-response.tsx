'use client'

import { cn } from '#/lib/utils'
import { cjk } from '@streamdown/cjk'
import type { ComponentProps } from 'react'
import { memo } from 'react'
import { Streamdown } from 'streamdown'

// Split from message.tsx so the Markdown renderer can be lazy-loaded.
export type MessageResponseProps = ComponentProps<typeof Streamdown>

// Replies are short scheduling notes: keep CJK line breaking, skip code/math/mermaid bundles.
const streamdownPlugins = { cjk }

export const MessageResponse = memo(
  ({ className, ...props }: MessageResponseProps) => (
    <Streamdown
      className={cn(
        'size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
        className,
      )}
      plugins={streamdownPlugins}
      {...props}
    />
  ),
  (prevProps, nextProps) =>
    prevProps.children === nextProps.children &&
    nextProps.isAnimating === prevProps.isAnimating,
)

MessageResponse.displayName = 'MessageResponse'
