import { describe, expect, it } from "vitest";
import { isAllowedUser } from "../src/auth.js";
import { decide } from "../src/webhook/decide.js";

const cfg = { botName: "sentinel", allowlist: ["carlo"], aliases: ["opus_55"] };
const payload = (o: any = {}) => ({
  action: "created",
  issue: { number: 7, state: "open", pull_request: {} },
  comment: { id: 11, body: "@sentinel code review", user: { login: "carlo", type: "User" }, author_association: "OWNER" },
  repository: { full_name: "o/r" }, installation: { id: 3 }, sender: { type: "User" },
  ...o,
});

describe("isAllowedUser", () => {
  it("requires allowlist AND association", () => {
    expect(isAllowedUser("Carlo", "OWNER", ["carlo"])).toBe(true);
    expect(isAllowedUser("carlo", "CONTRIBUTOR", ["carlo"])).toBe(false);
    expect(isAllowedUser("mallory", "OWNER", ["carlo"])).toBe(false);
    expect(isAllowedUser(undefined, "OWNER", ["carlo"])).toBe(false);
  });
});

describe("decide", () => {
  it("enqueues a valid command", () => {
    expect(decide("issue_comment", payload(), cfg)).toMatchObject({ kind: "enqueue", repo: "o/r", pr: 7, commentKind: "issue", command: { type: "code" } });
  });
  it("handles inline review comments", () => {
    const p = { action: "created", pull_request: { number: 4, state: "open" }, comment: payload().comment, repository: { full_name: "o/r" }, installation: { id: 3 }, sender: { type: "User" } };
    expect(decide("pull_request_review_comment", p, cfg)).toMatchObject({ kind: "enqueue", pr: 4, commentKind: "review" });
  });
  it("silently ignores disallowed users, bots, plain issues, edits and other events", () => {
    expect(decide("issue_comment", payload({ comment: { ...payload().comment, user: { login: "mallory" } } }), cfg)).toEqual({ kind: "ignore" });
    expect(decide("issue_comment", payload({ comment: { ...payload().comment, author_association: "NONE" } }), cfg)).toEqual({ kind: "ignore" });
    expect(decide("issue_comment", payload({ sender: { type: "Bot" } }), cfg)).toEqual({ kind: "ignore" });
    expect(decide("issue_comment", payload({ issue: { number: 7, state: "open" } }), cfg)).toEqual({ kind: "ignore" });
    expect(decide("issue_comment", payload({ action: "edited" }), cfg)).toEqual({ kind: "ignore" });
    expect(decide("push", payload(), cfg)).toEqual({ kind: "ignore" });
  });
  it("replies on an invalid option and on a closed PR", () => {
    const bad = payload({ comment: { ...payload().comment, body: "@sentinel code review gpt4" } });
    expect(decide("issue_comment", bad, cfg)).toMatchObject({ kind: "reply" });
    expect(decide("issue_comment", payload({ issue: { number: 7, state: "closed", pull_request: {} } }), cfg)).toMatchObject({ kind: "reply" });
  });
});

describe("decide: parts=<n>", () => {
  const body = (b: string, o: any = {}) => payload({ comment: { ...payload().comment, body: b, ...o } });
  it("passes parts to the job for an allowed user", () => {
    expect(decide("issue_comment", body("@sentinel code review parts=4"), cfg)).toMatchObject({ kind: "enqueue", command: { type: "code", parts: 4 } });
  });
  it("ignores parts=<n> from everyone who does not pass the allowlist, without a reply", () => {
    expect(decide("issue_comment", body("@sentinel code review parts=4", { user: { login: "mallory", type: "User" } }), cfg)).toEqual({ kind: "ignore" });
    expect(decide("issue_comment", body("@sentinel code review parts=4", { author_association: "CONTRIBUTOR" }), cfg)).toEqual({ kind: "ignore" });
    expect(decide("issue_comment", body("@sentinel code review parts=999", { user: { login: "mallory", type: "User" } }), cfg)).toEqual({ kind: "ignore" });
  });
  it("replies to an allowed user with an invalid value", () => {
    expect(decide("issue_comment", body("@sentinel code review parts=25"), cfg)).toMatchObject({ kind: "reply", text: expect.stringContaining("parts") });
  });
});

describe("decide: the allowlist comes before anything the bot would reply with", () => {
  const mallory = (o: any = {}) => payload({ comment: { ...payload().comment, user: { login: "mallory", type: "User" }, ...o } });
  it("ignores an outsider even on an invalid command (no reply containing text they chose)", () => {
    expect(decide("issue_comment", mallory({ body: "@sentinel code review nonsense" }), cfg)).toEqual({ kind: "ignore" });
  });
  it("ignores an outsider on a closed PR too", () => {
    expect(decide("issue_comment", { ...mallory(), issue: { number: 7, state: "closed", pull_request: {} } }, cfg)).toEqual({ kind: "ignore" });
  });
  it("allows MEMBER and COLLABORATOR on the allowlist, but not CONTRIBUTOR, NONE or FIRST_TIME_CONTRIBUTOR", () => {
    for (const a of ["MEMBER", "COLLABORATOR", "OWNER"]) expect(decide("issue_comment", payload({ comment: { ...payload().comment, author_association: a } }), cfg).kind, a).toBe("enqueue");
    for (const a of ["CONTRIBUTOR", "NONE", "FIRST_TIME_CONTRIBUTOR", "FIRST_TIMER", "MANNEQUIN", undefined])
      expect(decide("issue_comment", payload({ comment: { ...payload().comment, author_association: a } }), cfg).kind, String(a)).toBe("ignore");
  });
  it("ignores a bot author of the comment, even when the sender is a user", () => {
    expect(decide("issue_comment", payload({ comment: { ...payload().comment, user: { login: "carlo", type: "Bot" } } }), cfg)).toEqual({ kind: "ignore" });
  });
});
