import type { NormalizedNotification } from "@notify-hub/shared";
import { verifyGithub } from "../../security/hmac";
import { asObj, clip, header, type Connector } from "../types";

/**
 * GitHub webhooks. In the repo/org: Settings > Webhooks > Add webhook
 *   Payload URL: <ingestUrl>   Content type: application/json   Secret: <source secret>
 */
export const github: Connector = {
  type: "github",
  auth: "provider",

  verify: ({ secret, rawBody, headers }) => verifyGithub(secret, rawBody, headers["x-hub-signature-256"]),

  handshake: ({ headers }) => (header(headers, "x-github-event") === "ping" ? { status: 200, body: { ok: true, pong: true } } : null),

  normalize({ headers, body }): NormalizedNotification[] {
    const event = header(headers, "x-github-event");
    const delivery = header(headers, "x-github-delivery");
    const p = asObj(body);
    const repo = clip(p.repository?.full_name, 80) || "GitHub";
    const action: string | undefined = p.action;
    const dedupeKey = delivery ? `gh:${delivery}` : undefined;
    const out = (n: Omit<NormalizedNotification, "dedupeKey">): NormalizedNotification[] => [{ ...n, dedupeKey }];

    switch (event) {
      case "push": {
        if (p.deleted) return out({ title: `${repo}: branch deleted`, body: clip(p.ref, 120), url: p.repository?.html_url });
        const branch = String(p.ref ?? "").replace("refs/heads/", "");
        const n = Array.isArray(p.commits) ? p.commits.length : 0;
        return out({
          title: `${repo}: ${n || "new"} commit${n === 1 ? "" : "s"} on ${clip(branch, 40)}`,
          body: clip(`${p.pusher?.name ?? "someone"}: ${p.head_commit?.message ?? ""}`, 200),
          url: p.compare ?? p.head_commit?.url,
        });
      }
      case "pull_request": {
        const pr = asObj(p.pull_request);
        const interesting = ["opened", "reopened", "closed", "ready_for_review", "review_requested"];
        if (!action || !interesting.includes(action)) return [];
        const label = action === "closed" ? (pr.merged ? "merged" : "closed") : action.replace(/_/g, " ");
        return out({ title: `${repo} PR #${pr.number} ${label}`, body: clip(pr.title, 200), url: pr.html_url });
      }
      case "pull_request_review": {
        if (action !== "submitted") return [];
        const r = asObj(p.review);
        return out({
          title: `${repo} PR #${p.pull_request?.number}: review ${clip(r.state, 30).toLowerCase()}`,
          body: clip(`${r.user?.login ?? ""}: ${r.body ?? ""}`, 200),
          url: r.html_url,
        });
      }
      case "issues": {
        if (!action || !["opened", "closed", "reopened", "assigned"].includes(action)) return [];
        const i = asObj(p.issue);
        return out({ title: `${repo} issue #${i.number} ${action}`, body: clip(i.title, 200), url: i.html_url });
      }
      case "issue_comment": {
        if (action !== "created") return [];
        const c = asObj(p.comment);
        return out({
          title: `${repo} #${p.issue?.number}: ${c.user?.login ?? "someone"} commented`,
          body: clip(c.body, 200),
          url: c.html_url,
        });
      }
      case "workflow_run": {
        if (action !== "completed") return [];
        const w = asObj(p.workflow_run);
        const failed = ["failure", "timed_out", "cancelled", "startup_failure"].includes(w.conclusion);
        return out({
          title: `${repo}: ${clip(w.name, 60)} ${clip(w.conclusion, 20)}`,
          body: clip(`${w.head_branch ?? ""} · ${w.head_commit?.message ?? ""}`, 200),
          url: w.html_url,
          priority: failed ? "high" : "normal",
        });
      }
      case "release": {
        if (action !== "published") return [];
        const r = asObj(p.release);
        return out({ title: `${repo}: release ${clip(r.tag_name, 40)}`, body: clip(r.name ?? r.body, 200), url: r.html_url });
      }
      default:
        return []; // ignore noisy events (star, fork, watch, ...)
    }
  },
};
