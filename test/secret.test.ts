import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSecret } from "../src/secret.js";

describe("readSecret", () => {
  it("reads <NAME>_FILE and trims it", () => {
    const f = join(mkdtempSync(join(tmpdir(), "secret-")), "s");
    writeFileSync(f, "  abcdefghijklmnopqrst\n");
    expect(readSecret("X", { X_FILE: f })).toBe("abcdefghijklmnopqrst");
  });
  it("falls back to the plain env value", () => {
    expect(readSecret("X", { X: "plain" })).toBe("plain");
  });
  it("throws when the secret is missing", () => {
    expect(() => readSecret("X", {})).toThrow(/X/);
  });
  it("throws when the secret is empty or whitespace", () => {
    const f = join(mkdtempSync(join(tmpdir(), "secret-")), "s");
    writeFileSync(f, " \n");
    expect(() => readSecret("X", { X_FILE: f })).toThrow(/empty/);
    expect(() => readSecret("X", { X: "" })).toThrow(/empty/);
  });
  it("throws when the secret is shorter than the minimum", () => {
    expect(() => readSecret("X", { X: "short" }, { minLength: 16 })).toThrow(/short/);
    expect(readSecret("X", { X: "x".repeat(16) }, { minLength: 16 })).toHaveLength(16);
  });
});
