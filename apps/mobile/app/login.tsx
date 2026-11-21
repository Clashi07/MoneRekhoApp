import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { checkServerUrl, getApiUrl, setApiUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import { Button, Card, Field, T } from "@/lib/ui";

const MESSAGES = {
  invalid: "Wrong email or password.",
  taken: "That email is already registered.",
  weak: "Check the email and use a password with 10+ characters.",
  limited: "Too many attempts. Try again in a few minutes.",
  error: "Could not reach the server. Check your connection.",
} as const;

export default function Login() {
  const c = useTheme();
  const { status, login } = useAuth();
  const [signup, setSignup] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [server, setServer] = useState("");
  const [editServer, setEditServer] = useState(false);
  const [serverMsg, setServerMsg] = useState<string | null>(null);

  useEffect(() => {
    void getApiUrl().then(setServer);
  }, []);

  if (status === "authed") return <Redirect href="/inbox" />;

  async function submit() {
    setBusy(true);
    setError(null);
    const r = await login(email.trim(), password, signup);
    setBusy(false);
    if (r !== "ok") setError(MESSAGES[r]);
  }

  async function saveServer() {
    if (await setApiUrl(server)) {
      setServer((await getApiUrl()) ?? server);
      setEditServer(false);
      setServerMsg(null);
    } else setServerMsg("Use an https:// address. Plain http is only allowed for local testing.");
  }

  const secure = checkServerUrl(server)?.startsWith("https://");

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 80, gap: 14 }} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 4 }}>
          <T bold size={28}>MoneRekho</T>
          <T muted>All your notifications, one place.</T>
        </View>
        <Card>
          <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete={signup ? "new-password" : "current-password"} textContentType={signup ? "newPassword" : "password"} />
          {error && <T color={c.danger}>{error}</T>}
          <Button kind="primary" title={signup ? "Create account" : "Log in"} onPress={submit} busy={busy} disabled={!email || !password} />
          <Button title={signup ? "I already have an account" : "New here? Create an account"} onPress={() => setSignup((v) => !v)} />
        </Card>
        <Card>
          {editServer ? (
            <>
              <Field label="Server address" value={server} onChangeText={setServer} keyboardType="url" autoCorrect={false} placeholder="https://monerekho-api.onrender.com" />
              {serverMsg && <T size={12} color={c.danger}>{serverMsg}</T>}
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button kind="primary" title="Save" onPress={saveServer} />
                <Button title="Cancel" onPress={() => { setEditServer(false); void getApiUrl().then(setServer); }} />
              </View>
            </>
          ) : (
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <T size={12} muted>
                {secure ? "🔒 " : "⚠️ local · "}
                {server}
              </T>
              <Button title="Change" onPress={() => setEditServer(true)} />
            </View>
          )}
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
