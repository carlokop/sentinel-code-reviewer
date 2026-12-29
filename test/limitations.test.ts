import { describe, expect, it } from "vitest";
import { TRUNCATION_MARK } from "../src/review/context.js";
import { serviceLimitations } from "../src/review/limitations.js";

const none = { excluded: [], texts: { "commits.patch": "ok", "dependencies.patch": "ok" } };

describe("serviceLimitations", () => {
  it("is empty when nothing was cut or skipped", () => {
    expect(serviceLimitations(none)).toEqual([]);
  });
  it("reports truncated context files", () => {
    const l = serviceLimitations({ ...none, texts: { "commits.patch": `x\n${TRUNCATION_MARK}\n`, "dependencies.patch": "ok" } });
    expect(l).toHaveLength(1);
    expect(l[0]).toMatch(/commits\.patch/);
    expect(l[0]).toMatch(/truncated/);
  });
  it("reports excluded files, but not lockfiles that dependencies.patch covers", () => {
    expect(serviceLimitations({ ...none, excluded: ["package-lock.json", "web/yarn.lock"] })).toEqual([]);
    const l = serviceLimitations({ ...none, excluded: ["package-lock.json", "dist/app.js", "x.min.js"] });
    expect(l).toHaveLength(1);
    expect(l[0]).toMatch(/2 file/);
  });
});
