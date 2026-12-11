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

describe("decide: allowlist komt vóór alles wat de bot zou terugzeggen", () => {
  const mallory = (o: any = {}) => payload({ comment: { ...payload().comment, user: { login: "mallory", type: "User" }, ...o } });
  it("negeert een buitenstaander ook bij een ongeldig commando (geen reactie met tekst die hij zelf kiest)", () => {
    expect(decide("issue_comment", mallory({ body: "@sentinel code review nonsense" }), cfg)).toEqual({ kind: "ignore" });
  });
  it("negeert een buitenstaander ook op een gesloten PR", () => {
    expect(decide("issue_comment", { ...mallory(), issue: { number: 7, state: "closed", pull_request: {} } }, cfg)).toEqual({ kind: "ignore" });
  });
  it("laat MEMBER en COLLABORATOR van de allowlist toe, maar geen CONTRIBUTOR, NONE of FIRST_TIME_CONTRIBUTOR", () => {
    for (const a of ["MEMBER", "COLLABORATOR", "OWNER"]) expect(decide("issue_comment", payload({ comment: { ...payload().comment, author_association: a } }), cfg).kind, a).toBe("enqueue");
    for (const a of ["CONTRIBUTOR", "NONE", "FIRST_TIME_CONTRIBUTOR", "FIRST_TIMER", "MANNEQUIN", undefined])
      expect(decide("issue_comment", payload({ comment: { ...payload().comment, author_association: a } }), cfg).kind, String(a)).toBe("ignore");
  });
  it("negeert een bot-auteur van het commentaar, ook als de sender een gebruiker is", () => {
    expect(decide("issue_comment", payload({ comment: { ...payload().comment, user: { login: "carlo", type: "Bot" } } }), cfg)).toEqual({ kind: "ignore" });
  });
});
