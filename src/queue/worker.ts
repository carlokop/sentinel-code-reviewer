import type { Job, JobStore } from "./db.js";

/** In-process worker: up to `concurrency` jobs at once, never two for the same PR (enforced by JobStore.claim). */
export class Worker {
  private active = 0;
  private draining = false;
  private readonly inflight = new Set<Promise<unknown>>();
  constructor(
    private store: JobStore,
    private concurrency: number,
    private handle: (job: Job) => Promise<void>,
    private log: (msg: string) => void = () => {},
  ) {}

  /** Stops starting new jobs and resolves when the running ones are done (used on SIGTERM). */
  async drain(): Promise<void> {
    this.draining = true;
    await Promise.allSettled([...this.inflight]);
  }

  kick(): void {
    while (!this.draining && this.active < this.concurrency) {
      const job = this.store.claim();
      if (!job) return;
      this.active++;
      const p = this.handle(job)
        .then(() => this.store.finish(job.id, "done"))
        .catch((e) => {
          this.log(`job ${job.id} mislukt: ${e instanceof Error ? e.message : "onbekend"}`);
          this.store.finish(job.id, "failed", e instanceof Error ? e.message : "onbekend");
        })
        .finally(() => { this.active--; this.inflight.delete(p); this.kick(); });
      this.inflight.add(p);
    }
  }
}
