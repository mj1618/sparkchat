import { create } from "twrnc";

// One tw instance for the whole app, configured with the Spark palette.
const tw = create(require("../tailwind.config.js"));

export default tw;

/** Deterministic avatar hue per name — matches the web app's vibe. */
const AVATAR_COLORS = [
  "#41707E",
  "#6B5E8C",
  "#8C5E6B",
  "#5E8C6B",
  "#7E6741",
  "#41567E",
  "#8C7A5E",
  "#5E7A8C",
];

export function avatarColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0][0]!.toUpperCase();
  return (parts[0][0]! + parts[parts.length - 1][0]!).toUpperCase();
}
