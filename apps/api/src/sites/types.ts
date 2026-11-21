import type { NormalizedNotification, SiteCredentials, SiteId } from "@notify-hub/shared";

/** Cookies of a logged-in session. Kept in memory only; never persisted. */
export type SiteSession = Map<string, string>;

/** The site rejected the username/password. Never carries the password itself. */
export class SiteLoginError extends Error {}

export type SiteCheck =
  | { state: "login" } // session expired: log in again
  | { state: "unknown"; reason: string } // page not understood: do nothing
  | { state: "idle"; status: string } // nothing to notify ("No menu yet")
  | { state: "event"; status: string; notification: NormalizedNotification }
  /**
   * Something the user must act on before it closes (e.g. lunch menu): send `notification` once, then
   * `reminder(n)` while it is still unread, up to the source's limits.
   */
  | { state: "open"; status: string; notification: NormalizedNotification; reminder: (n: number) => NormalizedNotification }
  /** The thing closed: never notify (and stop reminders). */
  | { state: "closed"; status: string };

export interface SiteAdapter {
  id: SiteId;
  label: string;
  /** Throws SiteLoginError on wrong credentials, Error on anything else (network, site down). */
  login(creds: SiteCredentials): Promise<SiteSession>;
  check(session: SiteSession, now?: Date): Promise<SiteCheck>;
}

export type SiteRegistry = Partial<Record<SiteId, SiteAdapter>>;
