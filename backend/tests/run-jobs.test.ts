import { expect, it, vi } from 'vitest'

import { runJobs } from '../src/platform/jobs/run-jobs.js'

const limits = { idleMilliseconds: 100, maximumJobs: 2 }

it('limits a batch without sleeping or retrying a failed job', async () => {
  const run = vi.fn(async () => ({ status: 'retry-scheduled' }))
  expect(await runJobs(limits, { continuous: false }, run)).toEqual({ processed: 2, stopped: 'limit' })
  expect(run).toHaveBeenCalledTimes(2)
  const failure = new Error('claim failed')
  run.mockRejectedValueOnce(failure)
  await expect(runJobs(limits, { continuous: true }, run)).rejects.toBe(failure)
  expect(run).toHaveBeenCalledTimes(3)
})

it('resumes after idle and cancels the next timer without rescheduling', async () => {
  vi.useFakeTimers()
  try {
    const controller = new AbortController()
    const run = vi.fn(async () => ({ status: 'idle' }))
    const afterIdle = vi.fn(async () => undefined)
    const job = runJobs(limits, { continuous: true, signal: controller.signal }, run, afterIdle)
    await vi.advanceTimersByTimeAsync(99)
    expect(run).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(run).toHaveBeenCalledTimes(2)
    controller.abort()
    expect(await job).toEqual({ processed: 0, stopped: 'aborted' })
    expect(afterIdle).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
