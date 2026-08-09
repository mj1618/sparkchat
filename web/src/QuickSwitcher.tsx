import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  Avatar,
  GlobeIcon,
  HashIcon,
  LockIcon,
  SearchIcon,
  shortTime,
} from "./ui";
import { stripMentionTokens } from "./markdown";

type Channel = FunctionReturnType<typeof api.channels.listForWorkspace>[number];
type Member = FunctionReturnType<typeof api.workspaces.members>[number];

export type SwitcherPick =
  | { type: "channel"; channelId: Id<"channels"> }
  | { type: "user"; userId: Id<"users"> };

type Item =
  | { kind: "channel"; channel: Channel }
  | { kind: "user"; member: Member }
  | {
      kind: "message";
      channelId: Id<"channels">;
      label: string;
      text: string;
      authorName: string;
      time: number;
    };

/**
 * Cmd+K quick switcher + search: channels, people and full-text message
 * search in one box, Slack-style.
 */
export default function QuickSwitcher({
  workspaceId,
  channels,
  members,
  meId,
  isGuest = false,
  onPick,
  onClose,
}: {
  workspaceId: Id<"workspaces">;
  channels: Channel[];
  members: Member[];
  meId: Id<"users"> | null;
  /** Guests search only their shared chats — keep the copy scoped too. */
  isGuest?: boolean;
  onPick: (pick: SwitcherPick) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);

  const messageHits = useQuery(
    api.messages.search,
    debounced.length >= 2 ? { workspaceId, query: debounced } : "skip"
  );

  const needle = q.trim().toLowerCase();

  const channelItems = useMemo(
    () =>
      channels
        .filter((c) => c.kind !== "dm")
        .filter((c) => !needle || c.name.toLowerCase().includes(needle))
        .slice(0, needle ? 8 : 6)
        .map((channel): Item => ({ kind: "channel", channel })),
    [channels, needle]
  );

  const userItems = useMemo(
    () =>
      members
        .filter((m) => !m.isBot && m.userId !== meId)
        .filter((m) => !needle || m.name.toLowerCase().includes(needle))
        .slice(0, needle ? 6 : 5)
        .map((member): Item => ({ kind: "user", member })),
    [members, needle, meId]
  );

  const messageItems = useMemo(
    () =>
      (needle.length >= 2 ? messageHits ?? [] : []).map(
        (h): Item => ({
          kind: "message",
          channelId: h.channelId,
          label: h.channelLabel,
          text: stripMentionTokens(h.text),
          authorName: h.authorName,
          time: h._creationTime,
        })
      ),
    [messageHits, needle]
  );

  const items = useMemo(
    () => [...channelItems, ...userItems, ...messageItems],
    [channelItems, userItems, messageItems]
  );

  useEffect(() => {
    setSel(0);
  }, [needle, items.length]);

  useEffect(() => {
    const el = listRef.current?.querySelector('[data-selected="true"]');
    el?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  function pick(item: Item) {
    if (item.kind === "channel")
      onPick({ type: "channel", channelId: item.channel._id });
    else if (item.kind === "user")
      onPick({ type: "user", userId: item.member.userId });
    else onPick({ type: "channel", channelId: item.channelId });
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((s) => Math.min(s + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((s) => Math.max(s - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = items[sel];
      if (item) pick(item);
    } else if (e.key === "Escape") {
      onClose();
    }
  }

  const searching =
    needle.length >= 2 && debounced === q.trim() && messageHits === undefined;

  const renderItem = (item: Item, i: number) => {
    const selected = i === sel;
    const key =
      item.kind === "message"
        ? `m-${i}-${item.time}`
        : item.kind === "channel"
          ? `c-${item.channel._id}`
          : `u-${item.member.userId}`;
    const common = {
      className: `qs-item${selected ? " selected" : ""}`,
      "data-selected": selected ? "true" : undefined,
      onMouseEnter: () => setSel(i),
      onClick: () => pick(item),
    };
    if (item.kind === "channel") {
      return (
        <button key={key} {...common}>
          <span className="qs-glyph">
            {item.channel.kind === "private" ? (
              <LockIcon />
            ) : item.channel.kind === "external" ? (
              <GlobeIcon />
            ) : (
              <HashIcon />
            )}
          </span>
          <span className="qs-name">{item.channel.name}</span>
          {item.channel.unreadCount > 0 && (
            <span className="badge">{item.channel.unreadCount}</span>
          )}
        </button>
      );
    }
    if (item.kind === "user") {
      return (
        <button key={key} {...common}>
          <Avatar
            name={item.member.name}
            imageUrl={item.member.imageUrl}
            size={22}
          />
          <span className="qs-name">{item.member.name}</span>
          <span
            className={`presence${item.member.online ? " online" : ""}`}
            aria-hidden="true"
          />
        </button>
      );
    }
    return (
      <button key={key} {...common}>
        <div className="qs-msg">
          <div className="qs-msg-meta">
            <span className="qs-msg-channel">{item.label}</span>
            <span className="qs-msg-author">{item.authorName}</span>
            <span className="qs-msg-time">{shortTime(item.time)}</span>
          </div>
          <div className="qs-msg-text">{item.text}</div>
        </div>
      </button>
    );
  };
  const userOffset = channelItems.length;
  const messageOffset = channelItems.length + userItems.length;

  return (
    <div className="overlay qs-overlay" onMouseDown={onClose}>
      <div className="qs" onMouseDown={(e) => e.stopPropagation()}>
        <div className="qs-input-row">
          <SearchIcon />
          <input
            className="qs-input"
            placeholder={
              isGuest ? "Search" : "Search channels, people and messages"
            }
            value={q}
            autoFocus
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <kbd className="qs-esc">esc</kbd>
        </div>
        <div className="qs-list" ref={listRef}>
          {channelItems.length > 0 && (
            <div className="qs-section">Channels</div>
          )}
          {channelItems.map((it, i) => renderItem(it, i))}
          {userItems.length > 0 && (
            <div className="qs-section">Direct messages</div>
          )}
          {userItems.map((it, i) => renderItem(it, userOffset + i))}
          {(messageItems.length > 0 || searching) && (
            <div className="qs-section">Messages</div>
          )}
          {searching && messageItems.length === 0 && (
            <div className="qs-hint">Searching…</div>
          )}
          {messageItems.map((it, i) => renderItem(it, messageOffset + i))}
          {items.length === 0 && !searching && (
            <div className="qs-hint">
              {needle
                ? `No matches for “${q.trim()}”`
                : "Type to search channels, people and messages"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
