import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";
import { useTheme } from "./theme";

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const c = useTheme();
  return <View style={[s.card, { backgroundColor: c.surface, borderColor: c.border }, style]}>{children}</View>;
}

export function T({ children, muted, bold, size, color }: { children: React.ReactNode; muted?: boolean; bold?: boolean; size?: number; color?: string }) {
  const c = useTheme();
  return <Text style={{ color: color ?? (muted ? c.muted : c.text), fontWeight: bold ? "700" : "400", fontSize: size ?? 15 }}>{children}</Text>;
}

export function Button({ title, onPress, kind = "default", busy, disabled }: { title: string; onPress: () => void; kind?: "primary" | "default" | "danger"; busy?: boolean; disabled?: boolean }) {
  const c = useTheme();
  const bg = kind === "primary" ? c.brand : c.surface;
  const fg = kind === "primary" ? c.brandInk : kind === "danger" ? c.danger : c.text;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={busy || disabled}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, borderColor: kind === "primary" ? bg : c.border, opacity: pressed || busy || disabled ? 0.6 : 1 }]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontWeight: "600", fontSize: 15 }}>{title}</Text>}
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  const c = useTheme();
  const { label, ...rest } = props;
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: c.text, fontWeight: "600", fontSize: 13 }}>{label}</Text>
      <TextInput placeholderTextColor={c.muted} autoCapitalize="none" {...rest} style={[s.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]} />
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 },
  btn: { minHeight: 44, borderWidth: 1, borderRadius: 10, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 15 },
});
