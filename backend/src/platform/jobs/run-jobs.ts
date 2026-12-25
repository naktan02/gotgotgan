type RunOptions = Readonly<{ continuous: boolean; signal?: AbortSignal }>
type Limits = Readonly<{ maximumJobs: number; idleMilliseconds: number }>

export function waitForWork(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(done, milliseconds)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

export async function runJobs(
  limits: Limits,
  input: RunOptions,
  runOne: (signal: AbortSignal) => Promise<{ readonly status: string }>,
  afterIdle?: () => Promise<void>,
) {
  const signal = input.signal ?? new AbortController().signal
  let processed = 0
  while (!signal.aborted && (input.continuous || processed < limits.maximumJobs)) {
    const result = await runOne(signal)
    if (result.status !== 'idle') {
      processed += 1
      continue
    }
    if (!input.continuous) return { processed, stopped: 'idle' as const }
    await waitForWork(limits.idleMilliseconds, signal)
    if (!signal.aborted && afterIdle) await afterIdle()
  }
  return { processed, stopped: signal.aborted ? 'aborted' as const : 'limit' as const }
}
