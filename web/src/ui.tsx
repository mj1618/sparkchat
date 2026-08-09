import { useEffect, type ReactNode } from "react";

/* ---------- Brand ---------- */

export function SparkMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#1D1B26" />
      <path
        d="M18.7 4.5 8.5 17.6h5.6l-1.8 9.9 10.2-13.1h-5.6l1.8-9.9z"
        fill="#E8590C"
      />
    </svg>
  );
}

export function FullScreenLoader() {
  return (
    <div className="screen-center">
      <div className="spinner" aria-label="Loading" />
    </div>
  );
}

/* ---------- Avatar ---------- */

const AVATAR_COLORS = [
  "#B04A2F",
  "#7D6544",
  "#5C7350",
  "#41707E",
  "#6B5E8C",
  "#8C5470",
  "#4E6E8E",
  "#87684B",
];

export function avatarColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/**
 * Clerk's placeholder avatars (img.clerk.com payload {"type":"default"})
 * make everyone the same generic face — treat them as "no image" so our
 * per-user colored initials render instead. The backend also strips these,
 * but old rows may still carry one.
 */
function isDefaultClerkImage(url: string): boolean {
  const m = url.match(/^https:\/\/img\.clerk\.com\/([A-Za-z0-9_-]+={0,2})/);
  if (!m) return false;
  try {
    const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(b64)) as { type?: string };
    return payload.type === "default";
  } catch {
    return false;
  }
}

export function Avatar({
  name,
  imageUrl,
  emoji,
  size = 36,
}: {
  name: string;
  imageUrl?: string | null;
  /** Bot avatars: render this emoji instead of image/initials. */
  emoji?: string | null;
  size?: number;
}) {
  if (emoji) {
    return (
      <span
        className="avatar avatar-emoji"
        style={{ width: size, height: size, fontSize: Math.round(size * 0.62) }}
        aria-hidden="true"
      >
        {emoji}
      </span>
    );
  }
  if (imageUrl && isDefaultClerkImage(imageUrl)) imageUrl = null;
  if (imageUrl) {
    return (
      <img
        className="avatar"
        src={imageUrl}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
      />
    );
  }
  const label = size >= 28 ? initials(name) : (name.trim()[0] ?? "?").toUpperCase();
  return (
    <span
      className="avatar avatar-fallback"
      style={{
        width: size,
        height: size,
        background: avatarColor(name),
        fontSize: Math.round(size * (label.length > 1 ? 0.36 : 0.42)),
      }}
      aria-hidden="true"
    >
      {label}
    </span>
  );
}

/* ---------- Modal ---------- */

export function Modal({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className={`modal${wide ? " modal-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------- Icons (16px, stroke currentColor) ---------- */

function I({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function CloseIcon() {
  return (
    <I>
      <path d="M4 4l8 8M12 4l-8 8" />
    </I>
  );
}

export function PlusIcon() {
  return (
    <I>
      <path d="M8 3.5v9M3.5 8h9" />
    </I>
  );
}

export function EmojiPlusIcon() {
  return (
    <I>
      <circle cx="7" cy="8" r="5.2" />
      <path d="M5.2 9.1a2.6 2.6 0 0 0 3.6 0M5.6 6.7h.01M8.4 6.7h.01" />
      <path d="M12.2 2v4M14.2 4h-4" />
    </I>
  );
}

export function ThreadIcon() {
  return (
    <I>
      <path d="M13.5 7.2c0 2.8-2.5 5-5.5 5-.6 0-1.2-.1-1.8-.3L2.8 13l.9-2.6C2.9 9.5 2.5 8.4 2.5 7.2c0-2.8 2.5-5 5.5-5s5.5 2.2 5.5 5z" />
    </I>
  );
}

export function PencilIcon() {
  return (
    <I>
      <path d="M9.8 3.1l3.1 3.1-7.3 7.3-3.4.4.4-3.5 7.2-7.3z" />
    </I>
  );
}

export function TrashIcon() {
  return (
    <I>
      <path d="M2.8 4.3h10.4M6.2 4.3V2.9h3.6v1.4M4.1 4.3l.7 8.8h6.4l.7-8.8M6.6 6.8v3.8M9.4 6.8v3.8" />
    </I>
  );
}

export function PaperclipIcon() {
  return (
    <I>
      <path d="M13 7.4 8.2 12.2a3.4 3.4 0 0 1-4.8-4.8l5-5a2.3 2.3 0 0 1 3.2 3.2l-5 5a1.1 1.1 0 0 1-1.6-1.6l4.6-4.6" />
    </I>
  );
}

export function SendIcon() {
  return (
    <I>
      <path d="M2.5 8 13.5 2.8 10.6 13.5 8 9.5 2.5 8z" fill="currentColor" stroke="none" />
    </I>
  );
}

export function PeopleIcon() {
  return (
    <I>
      <circle cx="5.8" cy="5.4" r="2.4" />
      <path d="M1.8 13.2c.4-2.3 2-3.6 4-3.6s3.6 1.3 4 3.6" />
      <path d="M10.5 3.4a2.4 2.4 0 0 1 0 4M12 9.9c1.2.5 2 1.6 2.3 3.3" />
    </I>
  );
}

export function LockIcon() {
  return (
    <I size={14}>
      <rect x="3.2" y="6.8" width="9.6" height="6.5" rx="1.2" />
      <path d="M5.2 6.8V5a2.8 2.8 0 0 1 5.6 0v1.8" />
    </I>
  );
}

export function HashIcon({ size = 14 }: { size?: number }) {
  return (
    <I size={size}>
      <path d="M6.4 2.5 4.9 13.5M11.1 2.5 9.6 13.5M2.9 5.8h10.6M2.5 10.2h10.6" />
    </I>
  );
}

/** Globe with a slanted share arrow — marks externally shared chats. */
export function GlobeIcon({ size = 14 }: { size?: number }) {
  return (
    <I size={size}>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M2.4 8h11.2M8 2.4c-1.7 1.5-2.5 3.4-2.5 5.6S6.3 12.1 8 13.6c1.7-1.5 2.5-3.4 2.5-5.6S9.7 3.9 8 2.4z" />
    </I>
  );
}

export function ArrowUpRightIcon({ size = 14 }: { size?: number }) {
  return (
    <I size={size}>
      <path d="M4.5 11.5 11.5 4.5M5.8 4.5h5.7v5.7" />
    </I>
  );
}

export function LinkIcon() {
  return (
    <I>
      <path d="M6.5 9.5a3 3 0 0 0 4.3.2l2-2a3 3 0 0 0-4.3-4.3l-1 1" />
      <path d="M9.5 6.5a3 3 0 0 0-4.3-.2l-2 2a3 3 0 0 0 4.3 4.3l1-1" />
    </I>
  );
}

export function SearchIcon({ size = 15 }: { size?: number }) {
  return (
    <I size={size}>
      <circle cx="7" cy="7" r="4.4" />
      <path d="M10.4 10.4 13.6 13.6" />
    </I>
  );
}

export function UserIcon() {
  return (
    <I>
      <circle cx="8" cy="5.4" r="2.6" />
      <path d="M3.2 13.4c.6-2.6 2.5-4 4.8-4s4.2 1.4 4.8 4" />
    </I>
  );
}

export function SignOutIcon() {
  return (
    <I>
      <path d="M6.2 2.8H3.6a1 1 0 0 0-1 1v8.4a1 1 0 0 0 1 1h2.6" />
      <path d="M10 5.2 12.8 8 10 10.8M12.6 8H6" />
    </I>
  );
}

/** Little robot — marks bot entries and the Bots screen. */
export function BotIcon({ size = 15 }: { size?: number }) {
  return (
    <I size={size}>
      <rect x="2.8" y="5.6" width="10.4" height="7.4" rx="1.6" />
      <path d="M8 5.6V3.6" />
      <circle cx="8" cy="2.7" r="0.9" />
      <path d="M5.9 8.5v1.3M10.1 8.5v1.3M6.3 11.2h3.4" />
    </I>
  );
}

export function CheckIcon({ size = 15 }: { size?: number }) {
  return (
    <I size={size}>
      <path d="M3 8.6 6.4 12 13 4.6" />
    </I>
  );
}

export function CopyIcon() {
  return (
    <I>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.2" />
      <path d="M10.5 3.5v-.3A1.2 1.2 0 0 0 9.3 2H3.7a1.2 1.2 0 0 0-1.2 1.2v5.6a1.2 1.2 0 0 0 1.2 1.2h.3" />
    </I>
  );
}

export function DownloadIcon({ size = 15 }: { size?: number }) {
  return (
    <I size={size}>
      <path d="M8 2.5v7.3M4.8 6.8 8 10l3.2-3.2" />
      <path d="M2.8 12.9h10.4" />
    </I>
  );
}

/** Circular arrows — regenerate / rotate a link. */
export function RefreshIcon({ size = 14 }: { size?: number }) {
  return (
    <I size={size}>
      <path d="M13.2 6.4A5.5 5.5 0 0 0 3.6 4.6L2.6 5.8M2.8 9.6a5.5 5.5 0 0 0 9.6 1.8l1-1.2" />
      <path d="M2.5 2.8v3h3M13.5 13.2v-3h-3" />
    </I>
  );
}

/* ---------- File helpers ---------- */

/** "2.4 MB" style human size for attachment cards. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** Short uppercase kind label ("PDF", "PNG", "ZIP"…) from name/mime. */
export function fileKindLabel(name?: string | null, type?: string | null): string {
  const ext = name?.includes(".") ? name.split(".").pop() : null;
  if (ext && ext.length <= 4) return ext.toUpperCase();
  if (type) {
    const sub = type.split("/")[1] ?? "";
    if (sub && sub.length <= 4) return sub.toUpperCase();
    if (type.startsWith("image/")) return "IMG";
    if (type.startsWith("video/")) return "VIDEO";
    if (type.startsWith("audio/")) return "AUDIO";
    if (type.startsWith("text/")) return "TXT";
  }
  return "FILE";
}

/** Text-ish files get a small inline preview in the message list. */
export function isTextLike(type?: string | null, name?: string | null): boolean {
  if (type) {
    if (type.startsWith("text/")) return true;
    if (
      ["application/json", "application/xml", "application/x-yaml"].includes(
        type
      )
    )
      return true;
  }
  const ext = name?.includes(".") ? name.split(".").pop()?.toLowerCase() : null;
  return (
    !!ext &&
    ["txt", "md", "csv", "json", "log", "yaml", "yml", "xml"].includes(ext)
  );
}

/* ---------- Time helpers ---------- */

export function shortTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function dayLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((today.getTime() - day.getTime()) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString([], {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}
