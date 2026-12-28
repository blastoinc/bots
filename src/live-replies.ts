import { decide } from "./blasto-runtime.ts"

/** Reply text that Core streamed for a job, and how far into its events it was read. */
export interface Received {
  redact?: boolean
  received?: string
  cursor?: { at: string, count: number }
}

/** A job that someone is watching. text can be shown. partial is the unfinished message as Core sent it. ended asks the alarm to read the result now. */
export interface Followed extends Received {
  text: string
  partial?: string
  revision?: string
  follow: boolean
  ended: boolean
  due: number
  step?: Promise<void>
}

interface Next { follow: boolean, pace: number }

/** Reads that wait for a reply, and the text being written. In memory only, never in storage. */
export class LiveReplies {
  private readers = new Map<() => void, string>()
  private jobs = new Map<string, Followed>()
  private open = 0

  get waiting() { return this.readers.size }

  /** Something in this workspace changed. */
  wake(workspace: string) {
    for (const [wake, at] of this.readers) if (at === workspace) wake()
  }

  /** Ends after wake, after the next answer from Core, or when the time is up. */
  async sleep(workspace: string, ms: number, step?: Promise<void>) {
    let timer: ReturnType<typeof setTimeout> | null = null
    let wake = () => {}
    await new Promise<void>(resolve => {
      wake = resolve
      this.readers.set(wake, workspace)
      timer = setTimeout(wake, ms)
      void step?.then(wake)
    })
    clearTimeout(timer)
    this.readers.delete(wake)
  }

  get(job: string) { return this.jobs.get(job) }

  /** Everyone who watches a job shares one read at a time. It reads on only while someone asks for the next step. */
  follow(id: string, read: (job: Followed, wait: number) => Promise<Next>) {
    for (const [key, { step, due }] of this.jobs) if (!step && due < Date.now() - 60_000) this.jobs.delete(key)
    const job: Followed = this.jobs.get(id) ?? { text: "", follow: true, ended: false, due: 0 }
    this.jobs.set(id, job)
    if (!job.follow) return
    return job.step ??= this.step(job, read).catch(() => { job.follow = false }).finally(() => { job.step = undefined })
  }

  private async step(job: Followed, read: (job: Followed, wait: number) => Promise<Next>) {
    const early = job.due - Date.now()
    if (early > 0) await new Promise(resolve => setTimeout(resolve, early))
    const wait = job.revision ? Number(decide("job-wait", { open: this.open })) : 0
    const started = Date.now()
    if (wait) this.open++
    try {
      const { follow, pace } = await read(job, wait)
      job.follow = follow
      job.due = started + pace
    } finally {
      if (wait) this.open--
    }
  }
}
