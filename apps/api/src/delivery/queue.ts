import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";

export type DeliveryJob = { notificationId: string };
export type JobHandler = (job: DeliveryJob) => Promise<void>;

export interface DeliveryQueue {
  enqueue(job: DeliveryJob): Promise<void>;
  /** Begin consuming. Handler may throw to request a retry (exponential backoff, capped attempts). */
  start(handler: JobHandler): void;
  /** Resolves when nothing is queued or running (tests / graceful shutdown). */
  idle(): Promise<void>;
  close(): Promise<void>;
}

const MAX_ATTEMPTS = 5;

/** In-process queue with retries. Used when REDIS_URL is not set (dev, tests, single instance). */
export class MemoryQueue implements DeliveryQueue {
  private handler?: JobHandler;
  private inflight = new Set<Promise<void>>();
  private closed = false;
  constructor(private baseDelayMs = 1000) {}

  async enqueue(job: DeliveryJob) {
    this.run(job, 1);
  }
  start(handler: JobHandler) {
    this.handler = handler;
  }
  private run(job: DeliveryJob, attempt: number) {
    if (this.closed) return;
    const p = (async () => {
      try {
        // Not started yet (producer-only process) => nothing to do; durable queues are what Redis is for.
        if (!this.handler) return;
        await this.handler(job);
      } catch {
        if (attempt < MAX_ATTEMPTS && !this.closed) {
          const t = setTimeout(() => this.run(job, attempt + 1), this.baseDelayMs * 2 ** (attempt - 1));
          t.unref();
        }
      }
    })().finally(() => this.inflight.delete(p));
    this.inflight.add(p);
  }
  async idle() {
    while (this.inflight.size) await Promise.all([...this.inflight]);
  }
  async close() {
    this.closed = true;
    await this.idle();
  }
}

/** Durable queue on Redis (BullMQ): survives restarts, supports separate worker processes. */
export class BullQueue implements DeliveryQueue {
  private queue: Queue<DeliveryJob>;
  private worker?: Worker<DeliveryJob>;
  private conn: Redis;

  constructor(redisUrl: string) {
    // BullMQ requires maxRetriesPerRequest: null on its connections.
    this.conn = new Redis(redisUrl, { maxRetriesPerRequest: null });
    this.queue = new Queue<DeliveryJob>("delivery", {
      connection: this.conn,
      defaultJobOptions: {
        attempts: MAX_ATTEMPTS,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 7 * 86400 },
      },
    });
  }
  async enqueue(job: DeliveryJob) {
    // jobId = notification id: enqueueing twice for the same notification is a no-op.
    await this.queue.add("deliver", job, { jobId: job.notificationId });
  }
  start(handler: JobHandler) {
    this.worker = new Worker<DeliveryJob>("delivery", (j) => handler(j.data), {
      connection: this.conn.duplicate({ maxRetriesPerRequest: null }),
      concurrency: 10,
    });
  }
  async idle() {
    while ((await this.queue.getActiveCount()) + (await this.queue.getWaitingCount()) > 0) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  async close() {
    await this.worker?.close();
    await this.queue.close();
    this.conn.disconnect();
  }
}

export function createQueue(redisUrl?: string): DeliveryQueue {
  return redisUrl ? new BullQueue(redisUrl) : new MemoryQueue();
}
