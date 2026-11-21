import { IngestPayload } from "@notify-hub/shared";
import { PayloadError, type Connector } from "./types";

/** Any script / service: POST {title, body?, url?, priority?, dedupeKey?} with the source bearer token. */
export const generic: Connector = {
  type: "generic",
  auth: "token",
  normalize({ body }) {
    const parsed = IngestPayload.safeParse(body);
    if (!parsed.success) throw new PayloadError("invalid payload");
    return [parsed.data];
  },
};
