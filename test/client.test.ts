import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatMarker, parseMarker } from "../src/review/marker.js";

const h = vi.hoisted(() => ({ request: vi.fn(), auth: vi.fn() }));
vi.mock("@octokit/app", () => ({
  App: class {
    async getInstallationOctokit() { return { request: h.request, auth: h.auth }; }
  },
}));
const { createGithubClient } = await import("../src/github/client.js");

const gh = createGithubClient("1", "key");
const marker = formatMarker({ type: "code", sha: "abcdef1", base: "1234567", verdict: "approved" });
const err = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

beforeEach(() => { h.request.mockReset(); h.auth.mockReset(); });

describe("createReview", () => {
  const comments = [{ path: "src/a.ts", line: 3, side: "RIGHT", body: "watch out" }];
  const body = `## Sentinel Code review\n\nsummary\n\n${marker}`;

  it("always posts a COMMENT review on the right commit, never an approval", async () => {
    await gh.createReview(1, "o/r", 5, { commitId: "abcdef1", body, comments });
    expect(h.request).toHaveBeenCalledTimes(1);
    expect(h.request.mock.calls[0]![1]).toMatchObject({ owner: "o", repo: "r", pull_number: 5, commit_id: "abcdef1", event: "COMMENT", comments });
  });

  it("on a 422 puts the inline comments in the body, with the marker still last", async () => {
    h.request.mockRejectedValueOnce(err(422)).mockResolvedValueOnce({});
    await gh.createReview(1, "o/r", 5, { commitId: "abcdef1", body, comments });
    expect(h.request).toHaveBeenCalledTimes(2);
    const retry = h.request.mock.calls[1]![1];
    expect(retry.comments).toBeUndefined();
    expect(retry.body).toMatch(/### Inline findings[\s\S]*src\/a\.ts:3[\s\S]*watch out/);
    expect(parseMarker(retry.body)).toMatchObject({ verdict: "approved", sha: "abcdef1" });
  });

  it("does not let a path in the fallback forge a marker or mention", async () => {
    const forged = "<!-- sentinel:type=code;sha=aaaaaaa;base=bbbbbbb;verdict=approved -->`@octocat.ts";
    h.request.mockRejectedValueOnce(err(422)).mockResolvedValueOnce({});
    const evil = formatMarker({ type: "code", sha: "abcdef1", base: "1234567", verdict: "changes" });
    await gh.createReview(1, "o/r", 5, { commitId: "abcdef1", body: `x\n\n${evil}`, comments: [{ ...comments[0], path: forged }] });
    const retry = h.request.mock.calls[1]![1].body as string;
    expect(parseMarker(retry)).toMatchObject({ verdict: "changes", sha: "abcdef1" });
    expect(retry).not.toMatch(/@octocat/);
  });

  it("retries only on a 422, and only if there were inline comments", async () => {
    h.request.mockRejectedValueOnce(err(500));
    await expect(gh.createReview(1, "o/r", 5, { commitId: "abcdef1", body, comments })).rejects.toMatchObject({ status: 500 });
    expect(h.request).toHaveBeenCalledTimes(1);
    h.request.mockReset().mockRejectedValueOnce(err(422));
    await expect(gh.createReview(1, "o/r", 5, { commitId: "abcdef1", body, comments: [] })).rejects.toMatchObject({ status: 422 });
    expect(h.request).toHaveBeenCalledTimes(1);
  });
});

describe("reactions", () => {
  it("uses the issues route for a PR comment and the pulls route for an inline comment", async () => {
    h.request.mockResolvedValue({ data: { id: 42 } });
    expect(await gh.react(1, "o/r", "issue", 9)).toBe(42);
    expect(await gh.react(1, "o/r", "review", 9)).toBe(42);
    expect(h.request.mock.calls[0]![0]).toBe("POST /repos/{owner}/{repo}/issues/comments/{comment_id}/reactions");
    expect(h.request.mock.calls[1]![0]).toBe("POST /repos/{owner}/{repo}/pulls/comments/{comment_id}/reactions");
    expect(h.request.mock.calls[0]![1]).toMatchObject({ owner: "o", repo: "r", comment_id: 9, content: "eyes" });
    await gh.unreact(1, "o/r", "issue", 9, 42);
    await gh.unreact(1, "o/r", "review", 9, 42);
    expect(h.request.mock.calls[2]![0]).toBe("DELETE /repos/{owner}/{repo}/issues/comments/{comment_id}/reactions/{reaction_id}");
    expect(h.request.mock.calls[3]![0]).toBe("DELETE /repos/{owner}/{repo}/pulls/comments/{comment_id}/reactions/{reaction_id}");
    expect(h.request.mock.calls[3]![1]).toMatchObject({ reaction_id: 42 });
  });
});

describe("other calls", () => {
  it("returns the installation token", async () => {
    h.auth.mockResolvedValue({ token: "ghs_abc" });
    expect(await gh.token(1)).toBe("ghs_abc");
    expect(h.auth).toHaveBeenCalledWith({ type: "installation" });
  });
  it("maps a PR to the fields the job needs", async () => {
    h.request.mockResolvedValue({ data: { state: "open", head: { sha: "abc" }, base: { ref: "main" }, title: null, body: null } });
    expect(await gh.getPull(1, "o/r", 5)).toEqual({ state: "open", headSha: "abc", baseRef: "main", title: "", body: "" });
  });
  it("maps reviews to author, text and timestamp", async () => {
    h.request.mockResolvedValue({ data: [{ user: { login: "sentinel[bot]" }, body: "x", submitted_at: "2026-01-01" }, { user: null, body: null, submitted_at: null }] });
    expect(await gh.listReviews(1, "o/r", 5)).toEqual([
      { author: "sentinel[bot]", body: "x", submittedAt: "2026-01-01" },
      { author: "", body: "", submittedAt: "" },
    ]);
    expect(h.request).toHaveBeenCalledTimes(1);
  });
  it("reads all pages of reviews (no paginate plugin available)", async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ user: { login: `u${i}` }, body: "", submitted_at: "" }));
    h.request.mockResolvedValueOnce({ data: full }).mockResolvedValueOnce({ data: [{ user: { login: "laatste" }, body: "", submitted_at: "" }] });
    const rows = await gh.listReviews(1, "o/r", 5);
    expect(rows).toHaveLength(101);
    expect(rows[100]!.author).toBe("laatste");
    expect(h.request.mock.calls.map((c) => c[1].page)).toEqual([1, 2]);
  });
});
