import nodemailer from "nodemailer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import { createSenders } from "../src/delivery";
import { DiscordSender, isDiscordWebhookUrl } from "../src/delivery/discord";
import { EmailSender } from "../src/delivery/email";
import type { ChannelMessage, ChannelSender, ChannelUser } from "../src/delivery/types";
import { createSource, makeApp, signup, type TestCtx } from "./helpers";

class FakeChannel implements ChannelSender {
  sent: { user: ChannelUser; msg: ChannelMessage }[] = [];
  outcome: () => "sent" | "failed" = () => "sent";
  constructor(
    readonly kind: "discord" | "email",
    private owner: string,
  ) {}
  appliesTo(u: ChannelUser) {
    return u.email === this.owner;
  }
  async send(user: ChannelUser, msg: ChannelMessage) {
    const o = this.outcome();
    if (o === "sent") this.sent.push({ user, msg });
    return o;
  }
}

const WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/abcDEF_ghi-jkl";
const msg: ChannelMessage = {
  id: "n1",
  priority: "high",
  title: "Today's lunch is up 🍛",
  body: "beef + khichuri  or  Chicken + khichuri. @everyone pick yours",
  url: "https://khabo-ki.vercel.app/employee",
  source: "Khabo Ki?",
};

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await makeApp();
});
afterAll(() => ctx.close());

const ingest = (id: string, token: string | null, payload: unknown) =>
  ctx.app.inject({
    method: "POST",
    url: `/v1/ingest/${id}`,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    payload: JSON.stringify(payload),
  });

async function settle(done: () => boolean) {
  for (let i = 0; i < 40 && !done(); i++) {
    await ctx.deps.queue.idle();
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("account channels (Discord / email) in the delivery pipeline", () => {
  it("mirrors the owner's notifications to every channel, never another account's", async () => {
    const owner = await signup(ctx, "owner@example.com");
    const other = await signup(ctx, "someone-else@example.com");
    const discord = new FakeChannel("discord", owner.email);
    const email = new FakeChannel("email", owner.email);
    ctx.deps.senders.channels = [discord, email];

    const s = await createSource(ctx, owner.headers, { type: "generic", name: "Khabo Ki?" });
    const o = await createSource(ctx, other.headers);
    await ingest(s.source.id, s.secrets.token, { title: "Today's lunch is up", body: "beef + khichuri", url: "https://khabo-ki.vercel.app/employee" });
    await ingest(o.source.id, o.secrets.token, { title: "private to someone else" });
    await ctx.deps.queue.idle();

    for (const ch of [discord, email]) {
      expect(ch.sent).toHaveLength(1);
      expect(ch.sent[0]!.user.email).toBe("owner@example.com");
      expect(ch.sent[0]!.msg).toMatchObject({
        title: "Today's lunch is up",
        body: "beef + khichuri",
        url: "https://khabo-ki.vercel.app/employee",
        source: "Khabo Ki?",
      });
    }
    ctx.deps.senders.channels = undefined;
  });

  it("retries a failed channel without re-sending to the one that already succeeded", async () => {
    const u = await signup(ctx, "retry-owner@example.com");
    const discord = new FakeChannel("discord", u.email);
    const email = new FakeChannel("email", u.email);
    let calls = 0;
    email.outcome = () => (++calls < 3 ? "failed" : "sent");
    ctx.deps.senders.channels = [discord, email];

    const s = await createSource(ctx, u.headers);
    await ingest(s.source.id, s.secrets.token, { title: "retry me" });
    await settle(() => email.sent.length > 0);

    expect(email.sent).toHaveLength(1);
    expect(discord.sent).toHaveLength(1); // not duplicated by the retries
    const rows = await ctx.deps.db.query<{ channel: string; status: string }>(
      "SELECT channel, status FROM channel_deliveries ORDER BY channel",
    );
    expect(rows.filter((r) => r.status === "sent").map((r) => r.channel)).toEqual(expect.arrayContaining(["discord", "email"]));
    ctx.deps.senders.channels = undefined;
  });

  it("does not mirror suppressed (rule-muted) notifications", async () => {
    const u = await signup(ctx, "muted-owner@example.com");
    const discord = new FakeChannel("discord", u.email);
    ctx.deps.senders.channels = [discord];
    const s = await createSource(ctx, u.headers);
    const r = await ctx.app.inject({ method: "POST", url: "/v1/rules", headers: u.headers, payload: { type: "mute-source", sourceId: s.source.id } });
    expect(r.statusCode).toBe(201);
    await ingest(s.source.id, s.secrets.token, { title: "quiet please" });
    await ctx.deps.queue.idle();
    expect(discord.sent).toHaveLength(0);
    ctx.deps.senders.channels = undefined;
  });
});

describe("DiscordSender", () => {
  it("accepts only real Discord webhook URLs", () => {
    expect(isDiscordWebhookUrl(WEBHOOK)).toBe(true);
    expect(isDiscordWebhookUrl("https://discordapp.com/api/webhooks/1/x")).toBe(true);
    expect(isDiscordWebhookUrl("http://discord.com/api/webhooks/1/x")).toBe(false);
    expect(isDiscordWebhookUrl("https://evil.example.com/api/webhooks/1/x")).toBe(false);
    expect(isDiscordWebhookUrl("https://discord.com.evil.example/api/webhooks/1/x")).toBe(false);
    expect(isDiscordWebhookUrl("https://discord.com/api/users/@me")).toBe(false);
    expect(() => new DiscordSender("https://127.0.0.1/api/webhooks/1/x", "a@b.co")).toThrow();
  });

  it("posts an embed that can never ping anyone, and maps HTTP status to outcome", async () => {
    const calls: { url: string; body: unknown }[] = [];
    let status = 204;
    const http = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(null, { status });
    }) as unknown as typeof fetch;
    const d = new DiscordSender(WEBHOOK, "Owner@Example.com", http);

    expect(d.appliesTo({ id: "1", email: "owner@example.com" })).toBe(true);
    expect(d.appliesTo({ id: "2", email: "x@example.com" })).toBe(false);
    expect(await d.send({ id: "1", email: "owner@example.com" }, msg)).toBe("sent");
    expect(calls[0]!.url).toBe(WEBHOOK);
    expect(calls[0]!.body).toMatchObject({
      allowed_mentions: { parse: [] },
      embeds: [{ title: msg.title, description: msg.body, url: msg.url, color: 0xef4444, footer: { text: "Khabo Ki?" } }],
    });
    status = 429;
    expect(await d.send({ id: "1", email: "owner@example.com" }, msg)).toBe("failed");
  });
});

describe("EmailSender", () => {
  it("builds a plain-text mail through the real nodemailer pipeline; subject cannot inject headers", async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const e = new EmailSender("unused", "MoneRekho <noreply@example.com>", "owner@example.com", transport);
    const user = { id: "1", email: "owner@example.com" };

    const mail = e.buildMail(user, { ...msg, title: "Lunch\r\nBcc: victim@example.com" });
    expect(mail.subject).toBe("Lunch Bcc: victim@example.com");
    expect(mail.to).toBe("owner@example.com");
    expect(mail.text).toContain("beef + khichuri");
    expect(mail.text).toContain("https://khabo-ki.vercel.app/employee");
    expect(mail.headers).toMatchObject({ "X-Priority": "1" });

    const info = await transport.sendMail(mail);
    const raw = JSON.parse((info as unknown as { message: string }).message) as { subject: string; to: { address: string }[]; bcc?: unknown };
    expect(raw.to.map((t) => t.address)).toEqual(["owner@example.com"]);
    expect(raw.bcc).toBeUndefined();
    expect(await e.send(user, msg)).toBe("sent");
  });
});

describe("createSenders channel gating", () => {
  const base = { DATABASE_URL: "pglite://memory", DATA_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64") };
  it("needs an owner before mirroring anything", () => {
    const logs: string[] = [];
    const s = createSenders(loadConfig({ ...base, DISCORD_WEBHOOK_URL: WEBHOOK, SMTP_URL: "smtps://u:p@smtp.example.com:465", MAIL_FROM: "a@b.co" }), (m) => logs.push(m));
    expect(s.channels).toBeUndefined();
    expect(logs.join("\n")).toMatch(/discord disabled.*CHANNELS_OWNER_EMAIL/);
  });
  it("enables Discord + email when fully configured", () => {
    const s = createSenders(
      loadConfig({ ...base, CHANNELS_OWNER_EMAIL: "me@example.com", DISCORD_WEBHOOK_URL: WEBHOOK, SMTP_URL: "smtps://u:p@smtp.example.com:465", MAIL_FROM: "a@b.co" }),
    );
    expect(s.channels?.map((c) => c.kind)).toEqual(["discord", "email"]);
  });
});
