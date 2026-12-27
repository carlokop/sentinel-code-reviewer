import { describe, expect, it } from "vitest";
import { parseCommand } from "../src/webhook/command.js";

const A = ["opus_55", "sonnet_55", "fable_52"];
const p = (b: string) => parseCommand(b, "sentinel", A);

describe("parseCommand", () => {
  it("parses both types and spelling variants", () => {
    expect(p("@sentinel code review")).toEqual({ kind: "command", command: { type: "code" } });
    expect(p("@sentinel codereview")).toEqual({ kind: "command", command: { type: "code" } });
    expect(p("@Sentinel Security-Review")).toEqual({ kind: "command", command: { type: "security" } });
  });
  it("parses model and effort overrides in any order", () => {
    expect(p("@sentinel code review opus_55 high")).toEqual({ kind: "command", command: { type: "code", modelAlias: "opus_55", effort: "high" } });
    expect(p("@sentinel security review high sonnet_55")).toEqual({ kind: "command", command: { type: "security", modelAlias: "sonnet_55", effort: "high" } });
    expect(p("@sentinel codereview xhigh")).toEqual({ kind: "command", command: { type: "code", effort: "xhigh" } });
  });
  it("parses parts=<n> next to model and effort, in any order", () => {
    expect(p("@sentinel code review parts=3")).toEqual({ kind: "command", command: { type: "code", parts: 3 } });
    expect(p("@sentinel security review high parts=24 sonnet_55")).toEqual({ kind: "command", command: { type: "security", effort: "high", modelAlias: "sonnet_55", parts: 24 } });
    expect(p("@sentinel code review PARTS=1")).toEqual({ kind: "command", command: { type: "code", parts: 1 } });
  });
  it("accepts parts above 24 (no hard maximum)", () => {
    expect(p("@sentinel code review parts=25")).toEqual({ kind: "command", command: { type: "code", parts: 25 } });
    expect(p("@sentinel security review parts=130")).toEqual({ kind: "command", command: { type: "security", parts: 130 } });
  });
  it("refuses parts below 1, non-integers, more than 4 digits and a second parts=", () => {
    for (const bad of ["parts=0", "parts=10000", "parts=-1", "parts=1.5", "parts=", "parts=abc", "parts=007x", "parts=99999999999999999999"])
      expect(p(`@sentinel code review ${bad}`), bad).toMatchObject({ kind: "invalid", reason: expect.stringContaining("parts") });
    expect(p("@sentinel code review parts=2 parts=3")).toMatchObject({ kind: "invalid" });
  });
  it("reports unknown options and duplicates", () => {
    expect(p("@sentinel code review gpt4")).toMatchObject({ kind: "invalid" });
    expect(p("@sentinel code review low high")).toMatchObject({ kind: "invalid" });
    expect(p("@sentinel code review opus_55 sonnet_55")).toMatchObject({ kind: "invalid" });
  });
  it("ignores non-commands, quotes and code fences", () => {
    expect(p("hello")).toBeNull();
    expect(p("@sentinel what do you think")).toBeNull();
    expect(p("> @sentinel code review")).toBeNull();
    expect(p("```\n@sentinel code review\n```")).toBeNull();
    expect(p("please ask @sentinel code review")).toBeNull();
  });
  it("finds a command on a later line and uses only the first", () => {
    expect(p("thanks\n@sentinel security review\n@sentinel code review")).toEqual({ kind: "command", command: { type: "security" } });
  });
});

describe("parseCommand: range options", () => {
  const parse = (rest: string) => parseCommand(`@sentinel code review ${rest}`, "sentinel", []);
  it("reads pr-only and repeated exclude=, keeping the case of the path", () => {
    expect(parse("PR-only exclude=docs/**/*.svg exclude=README.md parts=2")).toMatchObject({
      kind: "command", command: { prOnly: true, exclude: ["docs/**/*.svg", "README.md"], parts: 2 },
    });
  });
  it.each(["exclude=", "exclude=:(top)x", "exclude=a b"])("refuses %s", (rest) => {
    expect(parse(rest)).toMatchObject({ kind: "invalid" });
  });
});
