// @vitest-environment jsdom
import { createElement, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentPanel } from './agent-panel'
import { defaultSettings } from '../domain/contracts'
import type { Snapshot } from '../domain/contracts'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
const snapshot: Snapshot = {
  settings: defaultSettings,
  settingsRevision: 1,
  events: [],
  tasks: [],
  preferences: [],
  proposals: [],
  messages: [],
  modelConfigured: true,
}
afterEach(cleanup)
// jsdom lacks the layout observers the auto-scrolling conversation uses.
Object.assign(globalThis, {
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
})
const props = {
  state: snapshot,
  busy: false,
  onSend: async () => true,
  onResolve: async () => false,
  selectedTaskId: null,
  clearTask: () => {},
  prompt: null,
  draft: '',
  setDraft: () => {},
  onPromptApplied: () => {},
}

describe('streamed agent run', () => {
  it('renders the pending request, tool steps and streamed reply', async () => {
    render(
      createElement(AgentPanel, {
        ...props,
        busy: true,
        live: {
          userText: 'Plan study',
          text: 'A draft is **waiting**',
          steps: [
            {
              id: 'call-1',
              tool: 'find_free_time',
              state: 'output-available',
              input: { date: '2026-10-19' },
              output: { windows: [{ start: '09:00', end: '10:00' }] },
            },
          ],
        },
      }),
    )
    expect(screen.getByText('Plan study')).toBeTruthy()
    expect(screen.getByText('agent.tools.find_free_time')).toBeTruthy()
    // Plain text shows first; Markdown renders once the lazy renderer loads.
    expect(await screen.findByText('waiting')).toBeTruthy()
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'agent.send' })
        .disabled,
    ).toBe(true)
  })
  it('offers suggestions on an empty conversation', () => {
    const setDraft = vi.fn()
    render(createElement(AgentPanel, { ...props, setDraft }))
    fireEvent.click(screen.getByRole('button', { name: 'agent.suggestion2' }))
    expect(setDraft).toHaveBeenCalledWith('agent.suggestion2')
  })
})

describe('draft text during a pending response', () => {
  for (const edit of [false, true]) {
    it(
      edit
        ? 'preserves a new draft typed while the response is pending'
        : 'clears the submitted text when it has not been edited',
      async () => {
        Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
          configurable: true,
          value: vi.fn(),
        })
        let finish!: (value: boolean) => void
        const response = new Promise<boolean>((resolve) => {
          finish = resolve
        })
        const onSend = vi.fn(() => response)
        function Harness() {
          const [draft, setDraft] = useState('First request')
          return createElement(AgentPanel, {
            state: snapshot,
            busy: false,
            onSend,
            onResolve: async () => false,
            selectedTaskId: null,
            clearTask: () => {},
            prompt: null,
            draft,
            setDraft,
            onPromptApplied: () => {},
          })
        }
        render(createElement(Harness))
        const input = screen.getByRole<HTMLTextAreaElement>('textbox')
        fireEvent.click(screen.getByRole('button', { name: 'agent.send' }))
        expect(onSend).toHaveBeenCalledWith('First request', true)
        if (edit)
          fireEvent.change(input, {
            target: { value: 'Next request in progress' },
          })
        await act(async () => {
          finish(true)
          await response
        })
        expect(input.value).toBe(edit ? 'Next request in progress' : '')
      },
    )
  }
})
