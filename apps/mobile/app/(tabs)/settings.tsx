import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Platform, ScrollView, Switch, View } from "react-native";
import type { SourceDto, SourceSecretsDto } from "@notify-hub/shared";
import { AlarmScreen } from "../../modules/alarm-screen";
import { NotificationListener, type InstalledApp } from "../../modules/notification-listener";
import { pushAlarmMode } from "@/lib/alarm";
import { api, getApiUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ensureKeyPair } from "@/lib/e2ee";
import { getLastPushError, registerForPush, unregisterPush, type PushResult } from "@/lib/push";
import { storage } from "@/lib/storage";
import { useTheme } from "@/lib/theme";
import { Button, Card, Field, T } from "@/lib/ui";

function ServerLine() {
  const [url, setUrl] = useState("");
  useFocusEffect(
    useCallback(() => {
      void getApiUrl().then(setUrl);
    }, []),
  );
  return <T size={12} muted>Server: {url} {url.startsWith("https://") ? "🔒" : "(local, USB only)"}</T>;
}

const PHONE_SOURCE = "This phone (forwarded)";

type PhoneRow = { id: string; name: string | null; alarmMode: string; created_at?: string; last_used_at?: string | null };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
/** "23 Nov 15:48" in this phone's own clock, or "never". */
function when(iso?: string | null): string {
  if (!iso) return "never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "?";
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const PUSH_TEXT: Record<PushResult, string> = {
  ok: "Notifications are on for this phone.",
  denied: "Permission denied. Allow notifications for MoneRekho in system settings.",
  unsupported: "Push on iOS needs Firebase Messaging wired in (see docs/mobile.md).",
  error: "Could not register. Check your connection and try again.",
};

export default function Settings() {
  const c = useTheme();
  const { logout } = useAuth();
  const [pushState, setPushState] = useState<PushResult | "off">("off");
  const [registered, setRegistered] = useState(false);
  const [e2ee, setE2ee] = useState(false);
  const [busy, setBusy] = useState(false);

  const [granted, setGranted] = useState(false);
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [fwdMsg, setFwdMsg] = useState<string | null>(null);
  const [alarmMsg, setAlarmMsg] = useState<string | null>(null);
  const [alarmLog, setAlarmLog] = useState("");
  const [alarmOn, setAlarmOn] = useState(true);
  const [email, setEmail] = useState<string | null>(null);
  const [phones, setPhones] = useState<PhoneRow[]>([]);
  const [phonesAt, setPhonesAt] = useState<Date | null>(null);
  const [phonesErr, setPhonesErr] = useState(false);
  const [myDeviceId, setMyDeviceId] = useState<string | null>(null);
  const [server, setServer] = useState("");
  const [fullScreenOk, setFullScreenOk] = useState(true);

  useFocusEffect(
    useCallback(() => {
      (async () => {
        setRegistered(!!(await storage.getDeviceId()));
        setE2ee(await storage.isE2eeOn());
        setAlarmOn(await storage.isAlarmOn());
        setEmail(await storage.getEmail()); // instant, works offline
        setServer(await getApiUrl());
        await loadPhones();
        const me = await api<{ user?: { email?: string } }>("/auth/me");
        if (me.ok && me.data.user?.email) {
          setEmail(me.data.user.email);
          await storage.setEmail(me.data.user.email); // also fills it in for sessions from before this existed
        }
        setFullScreenOk(AlarmScreen.canUseFullScreenIntent());
        setAlarmLog(AlarmScreen.lastAlarmLog());
        if (NotificationListener.supported) {
          setGranted(NotificationListener.isAccessGranted());
          setChosen(new Set(NotificationListener.getConfiguredPackages()));
          setApps(await NotificationListener.getInstalledApps());
        }
      })();
    }, []),
  );

  async function loadPhones() {
    setMyDeviceId(await storage.getDeviceId());
    const r = await api<{ devices?: PhoneRow[] }>("/devices");
    if (r.ok) {
      setPhones(r.data.devices ?? []);
      setPhonesAt(new Date());
      setPhonesErr(false);
    } else {
      setPhonesErr(true); // keep the old list on screen, but say it may be out of date
    }
  }

  // Keep the phone list live while this tab is open: a phone that logs in or flips its alarm switch shows up within seconds.
  useFocusEffect(
    useCallback(() => {
      const t = setInterval(() => void loadPhones(), 5000);
      return () => clearInterval(t);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  async function enablePush() {
    setBusy(true);
    const r = await registerForPush();
    setPushState(r);
    setRegistered(r === "ok");
    await loadPhones();
    setBusy(false);
  }

  async function toggleE2ee(on: boolean) {
    setE2ee(on);
    await storage.setE2ee(on);
    if (on) await ensureKeyPair();
    if (registered) await registerForPush(); // re-register so the server gets / drops the public key
  }

  /** Create-or-reuse the "This phone" source, then hand its token to the native listener. */
  async function saveForwarding() {
    setBusy(true);
    setFwdMsg(null);
    try {
      const list = await api<{ sources: SourceDto[] }>("/sources");
      let source = list.data.sources?.find((s) => s.name === PHONE_SOURCE);
      let secrets: SourceSecretsDto | undefined;
      if (source) {
        // The token is only shown once, so get a fresh one for the native side.
        secrets = (await api<{ secrets: SourceSecretsDto }>(`/sources/${source.id}/rotate`, { body: {} })).data.secrets;
      } else {
        const r = await api<{ source: SourceDto; secrets: SourceSecretsDto }>("/sources", { body: { type: "generic", name: PHONE_SOURCE } });
        source = r.data.source;
        secrets = r.data.secrets;
      }
      if (!source || !secrets?.token || !secrets.ingestUrl) throw new Error("source");

      // Forwarded copies are already on this phone: keep them inbox-only (no push back to the same phone).
      const rules = await api<{ rules: { rule: { type: string; sourceId?: string } }[] }>("/rules");
      if (!rules.data.rules?.some((x) => x.rule.type === "mute-source" && x.rule.sourceId === source!.id)) {
        await api("/rules", { body: { type: "mute-source", sourceId: source.id } });
      }

      if (chosen.size === 0) NotificationListener.clear();
      else NotificationListener.configure(secrets.ingestUrl, secrets.token, [...chosen]);
      setFwdMsg(chosen.size === 0 ? "Forwarding off." : `Forwarding ${chosen.size} app(s).`);
    } catch {
      setFwdMsg("Could not save. Check your connection.");
    }
    setBusy(false);
  }

  async function toggleAlarm(on: boolean) {
    setAlarmOn(on);
    setAlarmMsg(null);
    await storage.setAlarmOn(on);
    if (!(await pushAlarmMode(on))) {
      // Could not tell the server: keep the old setting so this switch never lies about what the phone will do.
      await storage.setAlarmOn(!on);
      setAlarmOn(!on);
      setAlarmMsg("Could not change it. Check your connection and try again.");
    }
  }

  async function testAlarm() {
    setBusy(true);
    setAlarmMsg(null);
    const r = await api<{ message?: string }>("/notifications/test-alarm", { method: "POST", body: {} });
    setAlarmMsg(
      r.ok
        ? registered
          ? alarmOn
            ? "Sent. It should ring within a few seconds."
            : "Sent as a normal notification, because the alarm switch is off."
          : "Sent, but notifications are not enabled on this phone yet. Tap Enable notifications above."
        : r.status === 0
          ? "No connection."
          : (r.data.message ?? "Could not send the test."),
    );
    setBusy(false);
    // The alarm writes its log a few seconds after the push arrives.
    setTimeout(() => setAlarmLog(AlarmScreen.lastAlarmLog()), 6000);
  }

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (q ? apps.filter((a) => a.label.toLowerCase().includes(q) || a.packageName.includes(q)) : apps).slice(0, 60);
  }, [apps, filter]);

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 12, gap: 12 }} keyboardShouldPersistTaps="handled">
      <Card>
        <T bold>Profile</T>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: "#4f46e5", alignItems: "center", justifyContent: "center" }}>
            <T bold size={20} color="#ffffff">{(email ?? "?").charAt(0).toUpperCase()}</T>
          </View>
          <View style={{ flex: 1 }}>
            <T muted size={12}>Logged in as</T>
            <T bold>{email ?? "…"}</T>
          </View>
        </View>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <T muted size={12}>Password</T>
          <T>••••••••••</T>
        </View>
        <T size={12} muted>
          Your password is never saved on this phone and cannot be shown. To use another account, log out below and log in again.
        </T>
        <T bold size={13}>Phones logged in to this account ({phones.length})</T>
        {phones.length === 0 ? (
          <T size={12} color="#dc2626">None yet. Tap "Enable notifications" below on every phone you want alarms on.</T>
        ) : (
          phones.map((p) => (
            <View key={p.id} style={{ gap: 1 }}>
              <T size={13}>
                {p.id === myDeviceId ? "📱 " : "• "}
                {p.name ?? "Android phone"}
                {p.id === myDeviceId ? " (this phone)" : ""}
              </T>
              <T size={12} color={p.alarmMode === "screen" ? "#16a34a" : "#dc2626"}>
                {p.alarmMode === "screen" ? "Alarm ON" : p.alarmMode === "off" ? "Alarm OFF: only a quiet notification" : "Alarm sound only (old app, update it)"}
              </T>
              <T size={11} muted>
                Logged in {when(p.created_at)} · last push {when(p.last_used_at)}
              </T>
            </View>
          ))
        )}
        <T size={11} muted>
          {phonesAt ? `Updated ${two(phonesAt.getHours())}:${two(phonesAt.getMinutes())}:${two(phonesAt.getSeconds())}, refreshes every 5 seconds.` : "Loading…"}
          {phonesErr ? " Could not reach the server: this list may be out of date." : ""}
        </T>
        {!registered && <Button kind="primary" title="Enable notifications on this phone" busy={busy} onPress={enablePush} />}
        {server ? <T size={12} muted>{server.startsWith("https://") ? "🔒 " : ""}{server.replace("https://", "").replace("http://", "")}</T> : null}
      </Card>

      {Platform.OS === "android" && (
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <T bold>Lunch alarm</T>
              <T size={12} muted>
                When Khabo Ki posts today's lunch, this phone rings like an alarm and the alarm opens on the screen, even when the phone is
                locked, on vibrate or on silent. It plays at full alarm volume and vibrates until you stop it. Off = a normal notification.
              </T>
            </View>
            <Switch value={alarmOn} onValueChange={toggleAlarm} />
          </View>
          {alarmOn && !fullScreenOk && (
            <>
              <T muted>To open the alarm over the lock screen, allow full-screen notifications for MoneRekho.</T>
              <Button title="Allow full-screen alarm" onPress={() => AlarmScreen.openFullScreenIntentSettings()} />
            </>
          )}
          {alarmOn && <T size={12} muted>Stop it with the red Stop button or the Stop action on the notification. It stops by itself after 3 minutes.</T>}
          {alarmMsg && <T muted>{alarmMsg}</T>}
          <Button title="Ring a test alarm now" busy={busy} onPress={testAlarm} />
          {alarmLog ? (
            <>
              <T size={12} bold>Last alarm on this phone</T>
              <T size={11} muted>{alarmLog.trim().split("\n").slice(0, 8).join("\n")}</T>
            </>
          ) : null}
        </Card>
      )}

      <Card>
        <T bold>Notifications on this phone</T>
        {pushState !== "off" && <T muted>{PUSH_TEXT[pushState]}</T>}
        {pushState === "error" && getLastPushError() ? <T size={12} muted>{getLastPushError()}</T> : null}
        {registered ? (
          <Button title="Turn off" busy={busy} onPress={async () => { await unregisterPush(); setRegistered(false); setPushState("off"); }} />
        ) : (
          <Button kind="primary" title="Enable notifications" busy={busy} onPress={enablePush} />
        )}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <T>End-to-end encrypted pushes</T>
            <T size={12} muted>Push text is sealed to a key that never leaves this phone. Google/FCM only sees ciphertext.</T>
          </View>
          <Switch value={e2ee} onValueChange={toggleE2ee} />
        </View>
      </Card>

      {Platform.OS === "android" && NotificationListener.supported && (
        <Card>
          <T bold>Forward other apps&apos; notifications</T>
          <T muted size={13}>
            Collect notifications from apps you choose into your inbox. Nothing is forwarded unless you tick the app. Avoid banking / OTP apps.
          </T>
          <T color={granted ? c.ok : c.danger}>{granted ? "✓ Notification access granted" : "Notification access not granted"}</T>
          {!granted && <Button title="Grant notification access" onPress={() => NotificationListener.openAccessSettings()} />}
          {granted && (
            <>
              <Field label="Find an app" value={filter} onChangeText={setFilter} placeholder="WhatsApp, Messenger…" />
              {shown.map((a) => (
                <View key={a.packageName} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <T>{a.label}</T>
                    <T size={11} muted>{a.packageName}</T>
                  </View>
                  <Switch
                    value={chosen.has(a.packageName)}
                    onValueChange={(on) =>
                      setChosen((prev) => {
                        const next = new Set(prev);
                        if (on) next.add(a.packageName);
                        else next.delete(a.packageName);
                        return next;
                      })
                    }
                  />
                </View>
              ))}
              {fwdMsg && <T muted>{fwdMsg}</T>}
              <Button kind="primary" title="Save forwarding" busy={busy} onPress={saveForwarding} />
            </>
          )}
        </Card>
      )}

      <Card>
        <ServerLine />
        <Button title="Log out" kind="danger" onPress={logout} />
      </Card>
    </ScrollView>
  );
}
