import * as SecureStore from "expo-secure-store";
import { storage } from "./storage";

const SERVER_KEY = "nh.server";
/** The live server. Release builds use it unless EXPO_PUBLIC_API_URL says otherwise; dev builds talk to the PC (emulator alias). */
export const PRODUCTION_API_URL = "https://monerekho-api.onrender.com";
export const DEFAULT_API_URL = (process.env.EXPO_PUBLIC_API_URL ?? (__DEV__ ? "http://10.0.2.2:4000" : PRODUCTION_API_URL)).replace(/\/$/, "");
let current: string | null = null;

/**
 * Passwords travel to this server, so it must be HTTPS. Plain http is only allowed to this device / the
 * dev PC over USB (localhost, 127.0.0.1) or the Android emulator's alias for it (10.0.2.2).
 */
export function checkServerUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    const local = ["localhost", "127.0.0.1", "10.0.2.2"].includes(u.hostname);
    if (u.protocol === "https:" || (u.protocol === "http:" && local)) return u.origin;
    return null;
  } catch {
    return null;
  }
}

export async function getApiUrl(): Promise<string> {
  if (current === null) {
    const saved = await SecureStore.getItemAsync(SERVER_KEY);
    current = (saved && checkServerUrl(saved)) || DEFAULT_API_URL;
  }
  return current;
}

/** Returns false (and changes nothing) for an unsafe or malformed address. */
export async function setApiUrl(raw: string): Promise<boolean> {
  const url = checkServerUrl(raw);
  if (!url) return false;
  await SecureStore.setItemAsync(SERVER_KEY, url);
  current = url;
  return true;
}

export type ApiResult<T> = { ok: boolean; status: number; data: T };

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: (() => void) | null) => {
  onUnauthorized = fn;
};

/** Bearer-token client (native apps have no cookie jar). `x-client: mobile` makes the API return the session token. */
export async function api<T = unknown>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<ApiResult<T>> {
  const token = opts.token === undefined ? await storage.getToken() : opts.token;
  let res: Response;
  try {
    res = await fetch(`${await getApiUrl()}/v1${path}`, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers: {
        "x-client": "mobile",
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    return { ok: false, status: 0, data: {} as T }; // offline / server down
  }
  let data = {} as T;
  try {
    data = (await res.json()) as T;
  } catch {
    /* empty body */
  }
  if (res.status === 401 && token) onUnauthorized?.();
  return { ok: res.ok, status: res.status, data };
}
