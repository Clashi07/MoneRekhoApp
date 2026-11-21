import dns from "node:dns";
import net from "node:net";
import { Agent, fetch as undiciFetch } from "undici";

/** True for loopback, private, link-local (cloud metadata!), CGNAT, multicast, reserved and unspecified addresses. */
export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === "::" || v === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPrivateIp(mapped[1]!);
    return v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff");
  }
  return true; // not an IP at all: refuse
}

export class SsrfError extends Error {}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/**
 * DNS lookup used by the connection itself. Because the socket connects to the address we validated
 * here, a hostname can't resolve to a public IP at check time and a private one at connect time.
 */
function guardedLookup(hostname: string, options: dns.LookupOptions, cb: LookupCb) {
  dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err, "", 0);
    const list = addrs as dns.LookupAddress[];
    if (list.length === 0 || list.some((a) => isPrivateIp(a.address))) {
      return cb(new SsrfError(`blocked address for ${hostname}`) as NodeJS.ErrnoException, "", 0);
    }
    if (options.all) return cb(null, list);
    cb(null, list[0]!.address, list[0]!.family);
  });
}

const agent = new Agent({ connect: { lookup: guardedLookup as never } });

/** Cheap syntactic pre-check (used at source creation for fast feedback; the real guard is guardedLookup). */
export function assertPublicHttpUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new SsrfError("invalid url");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new SsrfError("only http(s) allowed");
  if (u.username || u.password) throw new SsrfError("credentials in url not allowed");
  if (u.port && !["80", "443"].includes(u.port)) throw new SsrfError("port not allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && isPrivateIp(host)) throw new SsrfError("private address");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    throw new SsrfError("private hostname");
  }
  return u;
}

export type SafeFetchOptions = { maxBytes?: number; timeoutMs?: number; maxRedirects?: number; headers?: Record<string, string> };

/** Fetch a user-supplied URL safely: validated at every hop, size/time capped, no private networks. */
export async function safeFetchText(
  rawUrl: string,
  { maxBytes = 1_000_000, timeoutMs = 10_000, maxRedirects = 3, headers = {} }: SafeFetchOptions = {},
): Promise<{ status: number; text: string; finalUrl: string }> {
  let url = assertPublicHttpUrl(rawUrl);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await undiciFetch(url, {
      dispatcher: agent,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": "NotifyHub-Monitor/1.0", accept: "text/html,application/rss+xml,application/atom+xml,application/xml,text/xml,*/*;q=0.5", ...headers },
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get("location");
      await res.body?.cancel();
      if (!loc) throw new SsrfError("redirect without location");
      url = assertPublicHttpUrl(new URL(loc, url).toString());
      continue;
    }
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new SsrfError("response too large");
      }
      chunks.push(value);
    }
    return { status: res.status, text: Buffer.concat(chunks).toString("utf8"), finalUrl: url.toString() };
  }
  throw new SsrfError("too many redirects");
}
