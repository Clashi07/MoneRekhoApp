import type { SourceType } from "@notify-hub/shared";
import { generic } from "./generic";
import { github } from "./github";
import { gmail } from "./gmail";
import { slack } from "./slack";
import { telegram } from "./telegram";
import { urlMonitor } from "./url-monitor";
import type { Connector } from "./types";

export const connectors: Record<SourceType, Connector> = {
  generic,
  github,
  telegram,
  slack,
  gmail,
  "url-monitor": urlMonitor,
  // Server logs in and polls (workers/sites.ts); never accepts webhooks.
  "site-login": { type: "site-login", auth: "poll", normalize: () => [] },
};

export * from "./types";
