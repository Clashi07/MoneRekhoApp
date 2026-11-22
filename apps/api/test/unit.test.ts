import { describe, expect, it } from "vitest";
import type { Rule } from "@notify-hub/shared";
import { evaluateRules, inQuietHours } from "../src/rules/engine";
import { hmacHex, signNotifyHub, verifyGithub, verifyNotifyHub, verifySlack } from "../src/security/hmac";
import { createVault } from "../src/security/crypto";
import { hashPassword, verifyPassword } from "../src/security/password";
import { MemoryRateLimiter } from "../src/security/ratelimit";
import { assertPublicHttpUrl, isPrivateIp, SsrfError } from "../src/security/ssrf";
import { isAllowedPushEndpoint } from "../src/delivery/webpush";
import { github } from "../src/connectors/github";
import { slack } from "../src/connectors/slack";
import { telegram } from "../src/connectors/telegram";
import { gmail } from "../src/connectors/gmail";
import { generic } from "../src/connectors/generic";
import { normalizePageText, parseFeed, pollSource } from "../src/connectors/url-monitor";
import { PayloadError, type ConnectorCtx } from "../src/connectors/types";
import { FcmSender } from "../src/delivery/fcm";

const SRC = "00000000-0000-4000-8000-000000000001";
const ctx = (over: Partial<ConnectorCtx> = {}): ConnectorCtx => ({ headers: {}, rawBody: Buffer.from("{}"), body: {}, secret: "s", now: Date.now(), ...over });

describe("rules engine", () => {
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 0, 1, h, m));
  const base = { sourceId: SRC, title: "Deploy failed", body: "prod is down", priority: "normal" as const, now: at(12) };

  it("delivers by default", () => expect(evaluateRules([], base)).toEqual({ deliver: true }));

  it("mutes a source", () => {
    const r: Rule[] = [{ type: "mute-source", sourceId: SRC }];
    expect(evaluateRules(r, base)).toEqual({ deliver: false, reason: "muted" });
    expect(evaluateRules(r, { ...base, sourceId: "other" })).toEqual({ deliver: true });
  });

  it("exclude keyword beats include", () => {
    const r: Rule[] = [
      { type: "keyword", mode: "include", terms: ["deploy"] },
      { type: "keyword", mode: "exclude", terms: ["PROD"] },
    ];
    expect(evaluateRules(r, base)).toEqual({ deliver: false, reason: "excluded-keyword" });
  });

  it("include keywords act as an allow-list", () => {
    const r: Rule[] = [{ type: "keyword", mode: "include", terms: ["invoice"] }];
    expect(evaluateRules(r, base)).toEqual({ deliver: false, reason: "no-included-keyword" });
    expect(evaluateRules(r, { ...base, title: "Invoice paid" })).toEqual({ deliver: true });
  });

  it("quiet hours wrap past midnight and honour timezone", () => {
    // Bangladesh UTC+6: 22:00-07:00 local. 18:30 UTC = 00:30 local => quiet. 12:00 UTC = 18:00 local => not quiet.
    expect(inQuietHours(at(18, 30), "22:00", "07:00", 360)).toBe(true);
    expect(inQuietHours(at(12), "22:00", "07:00", 360)).toBe(false);
    expect(inQuietHours(at(0), "22:00", "07:00", -300)).toBe(false); // UTC-5: 00:00 UTC = 19:00 local
    expect(inQuietHours(at(3), "22:00", "07:00", -300)).toBe(true); // 03:00 UTC = 22:00 local
    expect(inQuietHours(at(5), "10:00", "10:00", 0)).toBe(false); // empty window
  });

  it("high priority can bypass quiet hours when allowed", () => {
    const q = (allow: boolean): Rule[] => [{ type: "quiet-hours", start: "00:00", end: "23:59", tzOffsetMinutes: 0, allowHighPriority: allow }];
    expect(evaluateRules(q(true), { ...base, priority: "high" })).toEqual({ deliver: true });
    expect(evaluateRules(q(false), { ...base, priority: "high" })).toEqual({ deliver: false, reason: "quiet-hours" });
    expect(evaluateRules(q(true), base)).toEqual({ deliver: false, reason: "quiet-hours" });
  });
});

describe("signatures", () => {
  const raw = Buffer.from('{"a":1}');
  it("github", () => {
    const sig = "sha256=" + hmacHex("sec", raw);
    expect(verifyGithub("sec", raw, sig)).toBe(true);
    expect(verifyGithub("wrong", raw, sig)).toBe(false);
    expect(verifyGithub("sec", Buffer.from('{"a":2}'), sig)).toBe(false);
    expect(verifyGithub("sec", raw, undefined)).toBe(false);
    expect(verifyGithub("sec", raw, "sha256=short")).toBe(false);
  });
  it("slack incl. replay window", () => {
    const now = Date.now();
    const ts = String(Math.floor(now / 1000));
    const sig = "v0=" + hmacHex("sec", `v0:${ts}:${raw.toString()}`);
    expect(verifySlack("sec", raw, ts, sig, now)).toBe(true);
    expect(verifySlack("sec", raw, ts, sig, now + 6 * 60_000)).toBe(false); // too old
    expect(verifySlack("sec", raw, ts, "v0=00", now)).toBe(false);
  });
  it("notifyhub signature", () => {
    const body = '{"title":"x"}';
    const h = signNotifyHub("sec", body);
    expect(verifyNotifyHub("sec", Buffer.from(body), h)).toBe(true);
    expect(verifyNotifyHub("sec", Buffer.from(body + " "), h)).toBe(false);
    expect(verifyNotifyHub("sec", Buffer.from(body), h, Date.now() + 10 * 60_000)).toBe(false);
    expect(verifyNotifyHub("sec", Buffer.from(body), "garbage")).toBe(false);
  });
});

describe("at-rest vault", () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  it("round-trips and binds to AAD", () => {
    const v = createVault(key);
    const c = v.encrypt("hello বাংলা", "user-1");
    expect(c).not.toContain("hello");
    expect(v.decrypt(c, "user-1")).toBe("hello বাংলা");
    expect(() => v.decrypt(c, "user-2")).toThrow();
  });
  it("detects tampering and uses a fresh IV every time", () => {
    const v = createVault(key);
    const a = v.encrypt("x", "u");
    expect(v.encrypt("x", "u")).not.toBe(a);
    const parts = a.split(".");
    parts[3] = (parts[3]![0] === "A" ? "B" : "A") + parts[3]!.slice(1); // flip a real data bit (not base64 padding bits)
    expect(() => v.decrypt(parts.join("."), "u")).toThrow();
  });
  it("rejects a wrong-size key", () => expect(() => createVault(Buffer.alloc(16).toString("base64"))).toThrow());
});

describe("password hashing", () => {
  it("verifies correct and rejects wrong", async () => {
    const h = await hashPassword("s3cret-passphrase");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("s3cret-passphrase", h)).toBe(true);
    expect(await verifyPassword("nope", h)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});

describe("rate limiter", () => {
  it("allows up to the limit then blocks", async () => {
    const l = new MemoryRateLimiter();
    for (let i = 0; i < 3; i++) expect((await l.hit("k", 3, 60)).allowed).toBe(true);
    expect((await l.hit("k", 3, 60)).allowed).toBe(false);
    expect((await l.hit("other", 3, 60)).allowed).toBe(true);
  });
});

describe("SSRF guard", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"])(
    "treats %s as private",
    (ip) => expect(isPrivateIp(ip)).toBe(true),
  );
  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"])("treats %s as public", (ip) => expect(isPrivateIp(ip)).toBe(false));

  it("rejects dangerous URLs", () => {
    for (const u of ["file:///etc/passwd", "ftp://example.com", "http://localhost/", "http://127.0.0.1/", "http://169.254.169.254/latest", "http://[::1]/", "https://user:pw@example.com/", "https://example.com:8443/", "http://foo.internal/"]) {
      expect(() => assertPublicHttpUrl(u), u).toThrow(SsrfError);
    }
    expect(assertPublicHttpUrl("https://example.com/feed.xml").hostname).toBe("example.com");
  });

  it("push endpoint allowlist", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/x")).toBe(true);
    expect(isAllowedPushEndpoint("https://evil.example.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com.evil.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/x")).toBe(false);
  });
});

describe("connectors", () => {
  it("generic validates strictly", () => {
    expect(generic.normalize(ctx({ body: { title: "hi" } }))[0]).toMatchObject({ title: "hi", body: "", priority: "normal" });
    expect(() => generic.normalize(ctx({ body: { title: "" } }))).toThrow(PayloadError);
    expect(() => generic.normalize(ctx({ body: { title: "x", url: "javascript:alert(1)" } }))).toThrow(PayloadError);
    expect(() => generic.normalize(ctx({ body: { title: "x", extra: 1 } }))).toThrow(PayloadError);
  });

  it("github: push, failed workflow = high priority, noise ignored, ping handshake", () => {
    const push = github.normalize(
      ctx({
        headers: { "x-github-event": "push", "x-github-delivery": "d1" },
        body: { ref: "refs/heads/main", repository: { full_name: "me/app" }, commits: [{}, {}], pusher: { name: "ana" }, head_commit: { message: "fix bug\n\nlong", url: "https://github.com/x" }, compare: "https://github.com/me/app/compare/a...b" },
      }),
    );
    expect(push[0]).toMatchObject({ title: "me/app: 2 commits on main", dedupeKey: "gh:d1", url: "https://github.com/me/app/compare/a...b" });

    const wf = github.normalize(
      ctx({ headers: { "x-github-event": "workflow_run" }, body: { action: "completed", repository: { full_name: "me/app" }, workflow_run: { name: "CI", conclusion: "failure", head_branch: "main", html_url: "https://github.com/r/1" } } }),
    );
    expect(wf[0]).toMatchObject({ title: "me/app: CI failure", priority: "high" });

    expect(github.normalize(ctx({ headers: { "x-github-event": "star" }, body: { action: "created" } }))).toEqual([]);
    expect(github.handshake!(ctx({ headers: { "x-github-event": "ping" } }))).toMatchObject({ status: 200 });
    expect(github.handshake!(ctx({ headers: { "x-github-event": "push" } }))).toBeNull();
  });

  it("telegram: verifies secret header, maps message", () => {
    expect(telegram.verify!(ctx({ secret: "abc", headers: { "x-telegram-bot-api-secret-token": "abc" } }))).toBe(true);
    expect(telegram.verify!(ctx({ secret: "abc", headers: { "x-telegram-bot-api-secret-token": "abd" } }))).toBe(false);
    expect(telegram.verify!(ctx({ secret: "abc" }))).toBe(false);
    const n = telegram.normalize(ctx({ body: { update_id: 9, message: { chat: { title: "Family" }, from: { first_name: "Ma" }, text: "dinner at 8" } } }));
    expect(n[0]).toMatchObject({ title: "Family", body: "Ma: dinner at 8", dedupeKey: "tg:9" });
    expect(telegram.normalize(ctx({ body: { update_id: 1, edited_message: {} } }))).toEqual([]);
  });

  it("slack: challenge + ignores bot/subtype events", () => {
    expect(slack.handshake!(ctx({ body: { type: "url_verification", challenge: "xyz" } }))).toEqual({ status: 200, body: { challenge: "xyz" } });
    const ok = slack.normalize(ctx({ body: { type: "event_callback", event_id: "Ev1", event: { type: "app_mention", text: "<@U1> ping" } } }));
    expect(ok[0]).toMatchObject({ title: "Slack: you were mentioned", dedupeKey: "slack:Ev1" });
    expect(slack.normalize(ctx({ body: { type: "event_callback", event: { type: "message", bot_id: "B1", text: "x" } } }))).toEqual([]);
    expect(slack.normalize(ctx({ body: { type: "event_callback", event: { type: "message", subtype: "message_changed" } } }))).toEqual([]);
  });

  it("gmail forwarder maps a mail and only keeps https links", () => {
    const n = gmail.normalize(ctx({ body: { from: "boss@x.com", subject: "Urgent", snippet: "call me", messageId: "m1", link: "http://insecure" } }));
    expect(n[0]).toMatchObject({ title: "Urgent", body: "boss@x.com — call me", dedupeKey: "gmail:m1", url: undefined });
  });
});

describe("url-monitor", () => {
  const rss = (items: string[]) =>
    `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>${items.map((i) => `<item><title>${i}</title><link>https://x.com/${i}</link><guid>${i}</guid><description>d ${i}</description></item>`).join("")}</channel></rss>`;
  const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>a1</id><title>A</title><link href="https://x.com/a" rel="alternate"/><summary>s</summary></entry></feed>`;
  const fetchOf = (text: string) => async () => ({ status: 200, text, finalUrl: "" });

  it("parses RSS and Atom", () => {
    expect(parseFeed(rss(["one", "two"])).map((i) => i.id)).toEqual(["two", "one"]); // oldest-first
    expect(parseFeed(atom)[0]).toMatchObject({ id: "a1", title: "A", link: "https://x.com/a" });
  });

  it("first poll records a baseline silently, then only new items notify", async () => {
    const cfg = { url: "https://x.com/feed", kind: "rss", intervalMinutes: 30 };
    const first = await pollSource(cfg, {}, fetchOf(rss(["a", "b"])));
    expect(first.notifications).toEqual([]);
    const second = await pollSource(cfg, first.state, fetchOf(rss(["a", "b", "c"])));
    expect(second.notifications.map((n) => n.title)).toEqual(["c"]);
    const third = await pollSource(cfg, second.state, fetchOf(rss(["a", "b", "c"])));
    expect(third.notifications).toEqual([]);
  });

  it("page mode ignores markup noise but catches real text changes", async () => {
    const cfg = { url: "https://x.com/p", kind: "page", intervalMinutes: 30 };
    const a = await pollSource(cfg, {}, fetchOf("<html><script>var t=1</script><p>Price: 10</p></html>"));
    expect(a.notifications).toEqual([]);
    const same = await pollSource(cfg, a.state, fetchOf("<html><script>var t=2</script>  <p>Price:   10</p></html>"));
    expect(same.notifications).toEqual([]);
    const changed = await pollSource(cfg, a.state, fetchOf("<html><p>Price: 12</p></html>"));
    expect(changed.notifications[0]).toMatchObject({ title: "Page changed" });
    expect(normalizePageText("<b>a</b>  <i>b</i><style>x{}</style>")).toBe("a b");
  });

  it("surfaces HTTP errors", async () => {
    await expect(pollSource({ url: "https://x.com/f", kind: "rss" }, {}, async () => ({ status: 500, text: "", finalUrl: "" }))).rejects.toThrow(/500/);
  });
});

describe("FCM message shape", () => {
  const f = new FcmSender({ project_id: "p", client_email: "e@p.iam.gserviceaccount.com", private_key: "k" });
  it("plain: notification block + data", () => {
    const m = f.buildMessage("tok", { id: "1", priority: "high", title: "T", body: "B", url: "https://x", source: "S" }).message;
    expect(m.notification).toEqual({ title: "T", body: "B" });
    expect(m.android.priority).toBe("HIGH");
    expect(m.data).toMatchObject({ id: "1", url: "https://x" });
  });
  it("alarm: routed to the app's alarm channel at high priority; normal pushes are not", () => {
    const a = f.buildMessage("tok", { id: "1", priority: "normal", alarm: true, title: "T", body: "B" }).message;
    expect(a.android.notification).toEqual({ channel_id: "alarm" });
    expect(a.android.priority).toBe("HIGH");
    expect(a.data).toMatchObject({ alarm: "1" });
    const n = f.buildMessage("tok", { id: "1", priority: "high", title: "T", body: "B" }).message;
    expect("notification" in n.android).toBe(false);
    expect("alarm" in n.data).toBe(false);
  });
  it("alarm + sealed: only the non-secret flag is added (the app picks the channel itself)", () => {
    const m = f.buildMessage("tok", { id: "1", priority: "normal", alarm: true, sealed: "OPAQUE" }).message;
    expect(m.data).toEqual({ id: "1", alarm: "1", sealed: "OPAQUE" });
    expect("notification" in m.android).toBe(false);
    expect("notification" in m).toBe(false);
  });
  it("sealed: data-only, no plaintext anywhere", () => {
    const m = f.buildMessage("tok", { id: "1", priority: "normal", sealed: "OPAQUE" });
    expect(JSON.stringify(m)).not.toMatch(/"title":"T"/);
    expect(m.message.data).toEqual({ id: "1", sealed: "OPAQUE" });
    expect("notification" in m.message).toBe(false);
  });
});

describe("FCM full-screen alarm (alarm_mode = screen)", () => {
  const f = new FcmSender({ project_id: "p", client_email: "e@p.iam.gserviceaccount.com", private_key: "k" });
  it("plain: data-only (title/body in data), high priority, no notification block", () => {
    const m = f.buildMessage("tok", { id: "1", priority: "high", alarm: true, alarmScreen: true, title: "T", body: "B", url: "https://x", source: "S" }).message;
    expect("notification" in m).toBe(false);
    expect("notification" in m.android).toBe(false);
    expect(m.android.priority).toBe("HIGH");
    expect(m.data).toEqual({ id: "1", alarm: "1", url: "https://x", source: "S", title: "T", body: "B" });
  });
  it("sealed: still opaque, no plaintext", () => {
    const m = f.buildMessage("tok", { id: "1", priority: "high", alarm: true, alarmScreen: true, sealed: "OPAQUE" }).message;
    expect(m.data).toEqual({ id: "1", alarm: "1", sealed: "OPAQUE" });
  });
});
