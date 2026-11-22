import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, setUnauthorizedHandler } from "./api";
import { ensurePushRegistered } from "./push";
import { storage } from "./storage";

type AuthState = {
  status: "loading" | "anon" | "authed";
  login(email: string, password: string, signup?: boolean): Promise<"ok" | "invalid" | "taken" | "weak" | "limited" | "error">;
  logout(): Promise<void>;
};

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthState["status"]>("loading");

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void storage.clearToken();
      void storage.clearEmail();
      setStatus("anon");
    });
    (async () => {
      const token = await storage.getToken();
      if (!token) return setStatus("anon");
      const r = await api("/auth/me", { token });
      // Offline (status 0) keeps the session so the app opens; a real 401 is handled by the interceptor.
      setStatus(r.ok || r.status === 0 ? "authed" : "anon");
    })();
    return () => setUnauthorizedHandler(null);
  }, []);

  // Signed in => make sure THIS phone is registered for pushes/alarms (every phone on the account rings).
  useEffect(() => {
    if (status === "authed") void ensurePushRegistered().catch(() => {});
  }, [status]);

  const login = useCallback<AuthState["login"]>(async (email, password, signup) => {
    const r = await api<{ token?: string }>(signup ? "/auth/signup" : "/auth/login", { body: { email, password }, token: null });
    if (r.ok && r.data.token) {
      await storage.setToken(r.data.token);
      await storage.setEmail(email);
      setStatus("authed");
      return "ok";
    }
    return r.status === 401 ? "invalid" : r.status === 409 ? "taken" : r.status === 400 ? "weak" : r.status === 429 ? "limited" : "error";
  }, []);

  const logout = useCallback(async () => {
    await api("/auth/logout", { body: {} });
    const id = await storage.getDeviceId();
    if (id) await api(`/devices/${id}`, { method: "DELETE" });
    await storage.clearToken();
    await storage.clearDeviceId();
    await storage.clearEmail();
    setStatus("anon");
  }, []);

  const value = useMemo(() => ({ status, login, logout }), [status, login, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
