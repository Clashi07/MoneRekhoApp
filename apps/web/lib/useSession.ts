"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { UserDto } from "@notify-hub/shared";
import { api } from "./api";

export type Session = { status: "loading" | "authed"; user: UserDto | null };

/** Resolves the cookie session. Sends visitors without one to /login. */
export function useSession(): Session {
  const router = useRouter();
  const [session, setSession] = useState<Session>({ status: "loading", user: null });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const r = await api<{ user: UserDto }>("/auth/me");
      if (cancelled) return;
      if (r.ok) setSession({ status: "authed", user: r.data.user });
      else router.replace("/login");
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  return session;
}
