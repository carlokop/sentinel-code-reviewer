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
