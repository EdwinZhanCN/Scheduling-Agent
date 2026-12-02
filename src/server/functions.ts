import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  preferenceInputSchema,
  settingsSchema,
  taskInputSchema,
} from '../domain/contracts'
import { chatStream, getService, safe } from './service.server'

export const getWorkspace = createServerFn({ method: 'GET' }).handler(() =>
  safe(() => getService().snapshot()),
)
/** Streams one agent run: accepted user message, reply text deltas, tool steps, then the snapshot. */
export const streamRequest = createServerFn({ method: 'POST' })
  .validator(
    z
      .object({
        text: z.string().trim().min(1).max(6000),
        taskId: z.string().max(80).nullable(),
        continueContext: z.boolean(),
      })
      .strict(),
  )
  .handler(async function* ({ data }) {
    yield* chatStream(
      getService(),
      data.text,
      data.taskId,
      data.continueContext,
    )
  })
export const resolveProposal = createServerFn({ method: 'POST' })
  .validator(
    z
      .object({
        id: z.string().max(80),
        decision: z.enum(['approve', 'reject']),
      })
      .strict(),
  )
  .handler(({ data }) =>
    safe(() => {
      const service = getService()
      service.store.resolveProposal(
        data.id,
        data.decision,
        new Date().toISOString(),
      )
      return service.snapshot()
    }),
  )
export const saveSettings = createServerFn({ method: 'POST' })
  .validator(settingsSchema)
  .handler(({ data }) =>
    safe(() => {
      const service = getService()
      service.store.saveSettings(data)
      return service.snapshot()
    }),
  )
export const savePreference = createServerFn({ method: 'POST' })
  .validator(preferenceInputSchema)
  .handler(({ data }) =>
    safe(() => {
      const service = getService()
      service.store.savePreference(data, new Date().toISOString())
      return service.snapshot()
    }),
  )
export const archivePreference = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().max(80) }).strict())
  .handler(({ data }) =>
    safe(() => {
      const service = getService()
      service.store.archivePreference(data.id)
      return service.snapshot()
    }),
  )
const icsContent = z.string().min(1).max(5_000_000)
/** Read-only: parses an uploaded .ics file into reviewable events. */
export const previewIcs = createServerFn({ method: 'POST' })
  .validator(z.object({ content: icsContent }).strict())
  .handler(({ data }) => safe(() => getService().previewIcs(data.content)))
/** Writes only the previewed events the user selected, re-derived from the file. */
export const importIcs = createServerFn({ method: 'POST' })
  .validator(
    z
      .object({
        content: icsContent,
        ids: z.array(z.string().max(80)).min(1).max(2000),
      })
      .strict(),
  )
  .handler(({ data }) =>
    safe(() => getService().importIcs(data.content, data.ids)),
  )
export const createTask = createServerFn({ method: 'POST' })
  .validator(taskInputSchema)
  .handler(({ data }) => safe(() => getService().createTask(data)))
export const setTaskStatus = createServerFn({ method: 'POST' })
  .validator(
    z
      .object({ id: z.string().max(80), status: z.enum(['todo', 'done']) })
      .strict(),
  )
  .handler(({ data }) =>
    safe(() => {
      const service = getService()
      service.store.setTaskStatus(data.id, data.status)
      return service.snapshot()
    }),
  )
