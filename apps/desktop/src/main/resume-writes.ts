/** Serialize each book and discard delayed saves older than a later interaction. */
export class ResumeWrites {
  private readonly latest = new Map<string, number>();
  private readonly queues = new Map<string, Promise<unknown>>();
  run(key: string, observedAt: unknown, write: () => Promise<void>): Promise<void> {
    if (typeof observedAt !== "number" || !Number.isFinite(observedAt) || observedAt < 0 || observedAt > Date.now() + 5000) return Promise.reject(new Error("Invalid reading interaction"));
    if (observedAt < (this.latest.get(key) ?? 0)) return Promise.resolve();
    this.latest.set(key, observedAt);
    const queued = (this.queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      if (observedAt < (this.latest.get(key) ?? 0)) return;
      await write();
    });
    this.queues.set(key, queued);
    void queued.finally(() => { if (this.queues.get(key) === queued) this.queues.delete(key); }).catch(() => undefined);
    return queued;
  }
}
