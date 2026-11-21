import { useColorScheme } from "react-native";

const light = { bg: "#f8fafc", surface: "#ffffff", text: "#0f172a", muted: "#64748b", border: "#e2e8f0", brand: "#4f46e5", brandInk: "#ffffff", danger: "#b91c1c", ok: "#15803d" };
const dark = { bg: "#0b1020", surface: "#131a2e", text: "#e6eaf5", muted: "#94a3b8", border: "#26304f", brand: "#818cf8", brandInk: "#0b1020", danger: "#f87171", ok: "#4ade80" };

export type Theme = typeof light;
export const useTheme = (): Theme => (useColorScheme() === "dark" ? dark : light);

export function timeAgo(iso: string): string {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
