import type { Config } from "../config";
import { khaboKiAdapter } from "./khabo-ki";
import type { SiteRegistry } from "./types";

export function createSites(config: Config, log: (m: string) => void = () => {}): SiteRegistry {
  const sites: SiteRegistry = {};
  if (config.KHABOKI_SUPABASE_URL && config.KHABOKI_SUPABASE_ANON_KEY) {
    sites["khabo-ki"] = khaboKiAdapter({ supabaseUrl: config.KHABOKI_SUPABASE_URL, anonKey: config.KHABOKI_SUPABASE_ANON_KEY });
  } else log("site khabo-ki disabled (set KHABOKI_SUPABASE_URL + KHABOKI_SUPABASE_ANON_KEY)");
  return sites;
}

export * from "./types";
