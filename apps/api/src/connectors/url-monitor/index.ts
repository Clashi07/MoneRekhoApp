import crypto from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import { UrlMonitorConfig, type NormalizedNotification } from "@notify-hub/shared";
import { safeFetchText } from "../../security/ssrf";
import { clip, type Connector } from "../types";

/** Not ingestable: a worker polls it (see workers/url-monitor.ts). */
export const urlMonitor: Connector = {
  type: "url-monitor",
  auth: "poll",
  normalize: () => [],
};

export type MonitorState = { seen?: string[]; hash?: string };
export type PollResult = { notifications: NormalizedNotification[]; state: MonitorState };

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: true });

const arr = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const text = (v: unknown): string => (typeof v === "string" ? v : v && typeof v === "object" && "#text" in v ? String((v as any)["#text"]) : "");

/** RSS 2.0 and Atom. Returns items oldest-first. */
export function parseFeed(source: string): { id: string; title: string; link?: string; summary: string }[] {
  const doc = xml.parse(source);
  const rssItems = arr(doc?.rss?.channel?.item);
  const atomItems = arr(doc?.feed?.entry);
  const items = [
    ...rssItems.map((i: any) => ({
      id: text(i.guid) || text(i.link) || text(i.title),
      title: text(i.title),
      link: text(i.link) || undefined,
      summary: text(i.description),
    })),
    ...atomItems.map((e: any) => {
      const links = arr(e.link);
      const href = (links.find((l: any) => l?.["@_rel"] === "alternate") ?? links[0])?.["@_href"];
      return { id: text(e.id) || href || text(e.title), title: text(e.title), link: href as string | undefined, summary: text(e.summary ?? e.content) };
    }),
  ].filter((i) => i.id);
  return items.reverse();
}

/** Strip scripts/styles/tags and collapse whitespace so cosmetic markup churn doesn't trigger alerts. */
export function normalizePageText(html: string): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function pollSource(
  rawConfig: Record<string, unknown>,
  state: MonitorState,
  fetchText: typeof safeFetchText = safeFetchText,
): Promise<PollResult> {
  const cfg = UrlMonitorConfig.parse(rawConfig);
  const res = await fetchText(cfg.url);
  if (res.status >= 400) throw new Error(`monitor fetch failed: HTTP ${res.status}`);

  if (cfg.kind === "rss") {
    const items = parseFeed(res.text);
    const seen = new Set(state.seen ?? []);
    const first = !state.seen; // first poll only records the baseline: no flood of old items
    const fresh = items.filter((i) => !seen.has(i.id));
    const notifications = first
      ? []
      : fresh.slice(-10).map((i) => ({
          title: clip(i.title || "New item", 120),
          body: clip(i.summary.replace(/<[^>]+>/g, " "), 300),
          url: i.link?.startsWith("https://") ? i.link : undefined,
          dedupeKey: `rss:${crypto.createHash("sha1").update(i.id).digest("hex")}`,
        }));
    const all = [...(state.seen ?? []), ...fresh.map((i) => i.id)].slice(-300);
    return { notifications, state: { ...state, seen: all } };
  }

  const hash = crypto.createHash("sha256").update(normalizePageText(res.text)).digest("hex");
  const changed = state.hash !== undefined && state.hash !== hash;
  return {
    notifications: changed
      ? [{ title: "Page changed", body: clip(cfg.url, 200), url: cfg.url.startsWith("https://") ? cfg.url : undefined, dedupeKey: `page:${hash}` }]
      : [],
    state: { ...state, hash },
  };
}
