import { describe, expect, it } from "vitest";
import { JobStore } from "../src/queue/db.js";

const job = (o: any = {}) => ({ repo: "o/r", pr: 1, installation: 9, type: "code" as const, modelAlias: null, effort: null, commentId: 5, commentKind: "issue" as const, ...o });

describe("JobStore", () => {
  it("dedupes deliveries", () => {
    const s = new JobStore(":memory:");
    expect(s.markDelivery("d1")).toBe(true);
    expect(s.markDelivery("d1")).toBe(false);
    s.pruneDeliveries(1000, Date.now() + 5000);
    expect(s.markDelivery("d1")).toBe(true);
  });
  it("dedupes the same active job but not a different override", () => {
    const s = new JobStore(":memory:");
    expect(s.enqueue(job())).not.toBeNull();
    expect(s.enqueue(job())).toBeNull();
    expect(s.enqueue(job({ modelAlias: "sonnet_55" }))).not.toBeNull();
    expect(s.enqueue(job({ type: "security" }))).not.toBeNull();
  });
  it("allows the same job again once the earlier one finished", () => {
    const s = new JobStore(":memory:");
    const id = s.enqueue(job())!;
    s.claim();
    s.finish(id, "done");
    expect(s.enqueue(job())).not.toBeNull();
  });
  it("locks per PR but lets other PRs run", () => {
    const s = new JobStore(":memory:");
    s.enqueue(job());
    s.enqueue(job({ type: "security" }));
    s.enqueue(job({ pr: 2 }));
    expect(s.claim()).toMatchObject({ pr: 1, type: "code" });
    expect(s.claim()).toMatchObject({ pr: 2 }); // pr 1 locked
    expect(s.claim()).toBeNull();
  });
  it("fails running jobs on recovery and keeps queued ones", () => {
    const s = new JobStore(":memory:");
    s.enqueue(job());
    s.enqueue(job({ pr: 2 }));
    s.claim();
    expect(s.failRunning()).toHaveLength(1);
    expect(s.claim()).toMatchObject({ pr: 2 });
  });
});
