import { App } from "@octokit/app";
import { safePath } from "../review/format.js";
import type { PastReview } from "../review/marker.js";

export interface PullInfo { state: string; headSha: string; baseRef: string; title: string; body: string }

export interface GithubClient {
  token(installation: number): Promise<string>;
  getPull(inst: number, repo: string, pr: number): Promise<PullInfo>;
  listReviews(inst: number, repo: string, pr: number): Promise<PastReview[]>;
  createReview(inst: number, repo: string, pr: number, args: { commitId: string; body: string; comments: any[] }): Promise<void>;
  comment(inst: number, repo: string, pr: number, body: string): Promise<void>;
  react(inst: number, repo: string, kind: "issue" | "review", commentId: number): Promise<number | null>;
  unreact(inst: number, repo: string, kind: "issue" | "review", commentId: number, reactionId: number): Promise<void>;
}

const split = (repo: string) => { const [owner, name] = repo.split("/"); return { owner: owner!, repo: name! }; };

export function createGithubClient(appId: string, privateKey: string): GithubClient {
  const app = new App({ appId, privateKey });
  const kit = (inst: number) => app.getInstallationOctokit(inst);
  return {
    async token(inst) {
      const o: any = await kit(inst);
      return (await o.auth({ type: "installation" })).token;
    },
    async getPull(inst, repo, pr) {
      const { data } = await (await kit(inst)).request("GET /repos/{owner}/{repo}/pulls/{pull_number}", { ...split(repo), pull_number: pr });
      return { state: data.state, headSha: data.head.sha, baseRef: data.base.ref, title: data.title ?? "", body: data.body ?? "" };
    },
    async listReviews(inst, repo, pr) {
      const o: any = await kit(inst);
      // @octokit/app levert geen paginate-plugin mee: zelf pagineren met request (100 per pagina, tot een korte pagina).
      const rows: any[] = [];
      for (let page = 1; ; page++) {
        const { data } = await o.request("GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews", { ...split(repo), pull_number: pr, per_page: 100, page });
        rows.push(...data);
        if (data.length < 100) break;
      }
      return rows.map((r: any) => ({ author: r.user?.login ?? "", body: r.body ?? "", submittedAt: r.submitted_at ?? "" }));
    },
    async createReview(inst, repo, pr, a) {
      const o = await kit(inst);
      const base = { ...split(repo), pull_number: pr, commit_id: a.commitId, event: "COMMENT" as const };
      try {
        await o.request("POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews", { ...base, body: a.body, comments: a.comments });
      } catch (e: any) {
        // 422: an inline position was rejected -> post without inline comments, findings stay in the body.
        if (e?.status !== 422 || !a.comments.length) throw e;
        const extra = a.comments.map((c) => `- \`${safePath(c.path)}:${c.line}\`\n\n  ${String(c.body).replace(/\n/g, "\n  ")}`).join("\n\n");
        const marker = /<!-- sentinel:[^>]*-->\s*$/.exec(a.body)?.[0] ?? "";
        const body = marker ? a.body.slice(0, a.body.length - marker.length) : a.body;
        await o.request("POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews", { ...base, body: `${body}\n\n### Inline bevindingen\n\n${extra}\n\n${marker}` });
      }
    },
    async comment(inst, repo, pr, body) {
      await (await kit(inst)).request("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", { ...split(repo), issue_number: pr, body });
    },
    async react(inst, repo, kind, commentId) {
      const o = await kit(inst);
      const route = kind === "issue"
        ? "POST /repos/{owner}/{repo}/issues/comments/{comment_id}/reactions"
        : "POST /repos/{owner}/{repo}/pulls/comments/{comment_id}/reactions";
      const { data } = await o.request(route, { ...split(repo), comment_id: commentId, content: "eyes" });
      return (data as any).id ?? null;
    },
    async unreact(inst, repo, kind, commentId, reactionId) {
      const o = await kit(inst);
      const route = kind === "issue"
        ? "DELETE /repos/{owner}/{repo}/issues/comments/{comment_id}/reactions/{reaction_id}"
        : "DELETE /repos/{owner}/{repo}/pulls/comments/{comment_id}/reactions/{reaction_id}";
      await o.request(route, { ...split(repo), comment_id: commentId, reaction_id: reactionId });
    },
  };
}
