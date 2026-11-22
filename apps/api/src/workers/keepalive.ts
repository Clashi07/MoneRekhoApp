/**
 * Render's free plan puts a web service to sleep after ~15 minutes without inbound requests, and a sleeping
 * server polls nothing, so the lunch menu would never be noticed. Requesting our own public /health URL counts
 * as inbound traffic and keeps the process (and the Khabo Ki poller) running. Returns a stop function.
 */
export function startKeepAlive(baseUrl: string, log: (m: string) => void = console.log, everyMs = 10 * 60_000, http: typeof fetch = fetch): () => void {
  const url = `${baseUrl.replace(/\/$/, "")}/health`;
  let failures = 0;
  const ping = async () => {
    try {
      const res = await http(url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      failures = 0;
    } catch (e) {
      // Log the first failure of a streak only, so a long outage does not flood the log.
      if (failures++ === 0) log(`keep-alive ping failed: ${e instanceof Error ? e.message : "unknown"}`);
    }
  };
  const t = setInterval(ping, everyMs);
  t.unref();
  return () => clearInterval(t);
}
