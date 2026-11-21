import * as Clipboard from "expo-clipboard";
import { Stack, router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { howTo, SITES, type SiteId, type SourceSecretsDto, type SourceType } from "@notify-hub/shared";
import { api } from "@/lib/api";
import { useTheme } from "@/lib/theme";
import { Button, Card, Field, T } from "@/lib/ui";

const TYPES: { type: SourceType; label: string }[] = [
  { type: "site-login", label: "🔒 Website login" },
  { type: "generic", label: "Script / webhook" },
  { type: "github", label: "GitHub" },
  { type: "telegram", label: "Telegram bot" },
  { type: "slack", label: "Slack" },
  { type: "gmail", label: "Gmail" },
  { type: "url-monitor", label: "Website / RSS" },
];

const SITE_ERRORS: Record<string, string> = {
  login_failed: "That phone or password was rejected by the site. Nothing was saved.",
  too_many_attempts: "Too many login attempts. Wait an hour and try again.",
  site_unreachable: "Couldn't reach the site right now. Nothing was saved; try again.",
  site_unavailable: "This site isn't enabled on the server.",
};

type Created = { type: SourceType; secrets: SourceSecretsDto | null; siteLabel?: string; minutes?: number };

export default function AddSource() {
  const c = useTheme();
  const [type, setType] = useState<SourceType>("site-login");
  const [name, setName] = useState("");
  const [secret, setSecret] = useState("");
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<"rss" | "page">("rss");
  const [minutes, setMinutes] = useState("30");
  const [site] = useState<SiteId>("khabo-ki");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [siteMinutes, setSiteMinutes] = useState("5");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  const siteInfo = SITES[site];
  const isSite = type === "site-login";
  const canSubmit = isSite ? username.trim().length > 0 && password.length > 0 : name.trim().length > 0;

  async function submit() {
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { type, name: (name.trim() || (isSite ? siteInfo.label : "")).slice(0, 60) };
    if (type === "slack" && secret) body.secret = secret;
    if (type === "url-monitor") body.config = { url: url.trim(), kind, intervalMinutes: Number(minutes) || 30 };
    const every = Math.min(1440, Math.max(5, Number(siteMinutes) || 5));
    if (isSite) {
      body.config = { site, intervalMinutes: every };
      body.credentials = { username: username.trim(), password };
    }
    const r = await api<{ secrets: SourceSecretsDto | null; error?: string }>("/sources", { body });
    // The password never stays in this screen's memory longer than the request.
    if (isSite) setPassword("");
    setBusy(false);
    if (r.ok) setCreated({ type, secrets: r.data.secrets, siteLabel: siteInfo.label, minutes: every });
    else if (r.status === 0) setError("Could not reach the server.");
    else setError((isSite && r.data.error && SITE_ERRORS[r.data.error]) || "Check the fields and try again.");
  }

  const copy = (v: string) => Clipboard.setStringAsync(v);

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 12, gap: 12 }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ headerShown: true, title: "Add source", headerStyle: { backgroundColor: c.surface }, headerTintColor: c.text }} />

      {created && created.type === "site-login" ? (
        <Card>
          <T bold>✓ Connected to {created.siteLabel}</T>
          <T muted>
            Your login worked. MoneRekho checks {created.siteLabel} every {created.minutes} min and notifies you when something new appears
            (for Khabo Ki?: when today's lunch menu is posted).
          </T>
          <T muted size={12}>
            🔒 Your password is stored encrypted on the MoneRekho server, used only to log in to {created.siteLabel}, and is never shown again,
            not even to you. If the site rejects it, checking stops and you're asked for a new one. Delete the source to erase it.
          </T>
          <Button kind="primary" title="Done" onPress={() => router.back()} />
        </Card>
      ) : created ? (
        <Card>
          <T bold>Save these now</T>
          <T muted>Shown only once. Anyone with them can send notifications as this source.</T>
          {(
            [
              ["Ingest URL", created.secrets?.ingestUrl],
              ["Token", created.secrets?.token],
              ["Secret", created.secrets?.secret],
            ] as const
          )
            .filter(([, v]) => v)
            .map(([label, v]) => (
              <View key={label} style={{ gap: 4 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <T muted size={12}>{label}</T>
                  <Button title="Copy" onPress={() => copy(v!)} />
                </View>
                <Text selectable style={{ color: c.text, fontFamily: "monospace", fontSize: 12 }}>{v}</Text>
              </View>
            ))}
          <T muted size={12}>Try it</T>
          {created.secrets && <Text selectable style={{ color: c.text, fontFamily: "monospace", fontSize: 12 }}>{howTo(created.type, created.secrets)}</Text>}
          <Button kind="primary" title="Done" onPress={() => router.back()} />
        </Card>
      ) : (
        <Card>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {TYPES.map((x) => (
              <Pressable
                key={x.type}
                onPress={() => {
                  setType(x.type);
                  setError(null);
                }}
                style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: type === x.type ? c.brand : c.border, backgroundColor: type === x.type ? c.brand : c.surface }}
              >
                <Text style={{ color: type === x.type ? c.brandInk : c.text, fontWeight: "600" }}>{x.label}</Text>
              </Pressable>
            ))}
          </View>

          {isSite ? (
            <>
              <T muted size={12}>MoneRekho logs in for you and watches the page. Pick the site:</T>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button kind="primary" title={`✓ ${siteInfo.label}`} onPress={() => {}} />
              </View>
              <Field label={`${siteInfo.label} ${siteInfo.usernameLabel.toLowerCase()}`} value={username} onChangeText={setUsername} placeholder={siteInfo.usernameHint} keyboardType="phone-pad" autoComplete="off" importantForAutofill="no" maxLength={20} />
              <Field label={`${siteInfo.label} password`} value={password} onChangeText={setPassword} secureTextEntry autoComplete="off" importantForAutofill="no" autoCorrect={false} contextMenuHidden maxLength={200} />
              <Field label="Check every (minutes)" value={siteMinutes} onChangeText={setSiteMinutes} keyboardType="number-pad" maxLength={4} />
              <Field label="Name (optional)" value={name} onChangeText={setName} placeholder={siteInfo.label} maxLength={60} />
              <T muted size={12}>
                🔒 Checked once with {siteInfo.label} before saving. Stored encrypted, never shown again. Don't want to share a password? Use Settings → "Forward other apps' notifications" with the {siteInfo.label} app instead.
              </T>
            </>
          ) : (
            <>
              <Field label="Name" value={name} onChangeText={setName} placeholder="My CI server" maxLength={60} />
              {type === "slack" && <Field label="Slack signing secret (optional)" value={secret} onChangeText={setSecret} secureTextEntry />}
              {type === "url-monitor" && (
                <>
                  <Field label="URL to watch" value={url} onChangeText={setUrl} keyboardType="url" placeholder="https://example.com/feed.xml" />
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <View style={{ flex: 1 }}><Button title={kind === "rss" ? "✓ New feed items" : "New feed items"} onPress={() => setKind("rss")} /></View>
                    <View style={{ flex: 1 }}><Button title={kind === "page" ? "✓ Page changes" : "Page changes"} onPress={() => setKind("page")} /></View>
                  </View>
                  <Field label="Check every (minutes)" value={minutes} onChangeText={setMinutes} keyboardType="number-pad" />
                </>
              )}
            </>
          )}
          {error && <T color={c.danger}>{error}</T>}
          <Button kind="primary" title={isSite ? "Verify & connect" : "Create source"} onPress={submit} busy={busy} disabled={!canSubmit} />
        </Card>
      )}
    </ScrollView>
  );
}
