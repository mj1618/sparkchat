import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { useQuery, useMutation, usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  Avatar,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  EmojiPlusIcon,
  GlobeIcon,
  HashIcon,
  LinkIcon,
  LockIcon,
  Modal,
  PaperclipIcon,
  PencilIcon,
  PeopleIcon,
  PlusIcon,
  RefreshIcon,
  SendIcon,
  ThreadIcon,
  TrashIcon,
  dayLabel,
  fileKindLabel,
  formatBytes,
  isTextLike,
  shortTime,
} from "./ui";
import { renderMarkdown, mentionToken } from "./markdown";
import { EmojiPicker } from "./emoji";

type Msg = FunctionReturnType<typeof api.messages.list>["page"][number];
type ChannelSummary = FunctionReturnType<
  typeof api.channels.listForWorkspace
>[number];

const GROUP_WINDOW_MS = 5 * 60 * 1000;

export default function ChannelView({
  channelId,
  summary,
  canManage = true,
}: {
  channelId: Id<"channels">;
  summary: ChannelSummary | undefined;
  /** false for guests — hides topic editing */
  canManage?: boolean;
}) {
  const info = useQuery(api.channels.get, { channelId });
  const [threadId, setThreadId] = useState<Id<"messages"> | null>(null);
  const [membersOpen, setMembersOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const scrollerRef = useRef<() => void>(() => {});

  const dmUser = info?.dmOtherUser ?? summary?.dmOtherUser ?? null;
  const isDm = (info?.kind ?? summary?.kind) === "dm";
  const name = isDm ? dmUser?.name ?? "" : info?.name ?? summary?.name ?? "";
  const kind = info?.kind ?? summary?.kind ?? "channel";
  const workspaceId = info?.workspaceId ?? summary?.workspaceId;
  const isExternal = kind === "external";
  // Single source of truth: channels.get counts exactly who the members
  // popover lists (bots included), so the two can never disagree.
  const memberCount = info?.memberCount ?? null;
  const composerTarget = isDm ? name : `#${name}`;

  // External chats surface the *other side's* people right in the header —
  // the host team sees the client's faces, a guest sees the host team's.
  const extMembers = useQuery(
    api.channels.members,
    isExternal ? { channelId } : "skip"
  );
  const externalPeople = (extMembers ?? []).filter((m) => m.badge !== null);
  const externalStackTitle =
    externalPeople.length > 0
      ? `${externalPeople[0].badge}: ${externalPeople.map((m) => m.name).join(", ")}`
      : "";

  return (
    <main className="main">
      <div className="ch-col">
        <header className="ch-head">
          {isDm ? (
            <div className="ch-title">
              <Avatar name={name} imageUrl={dmUser?.imageUrl} size={24} />
              <h1>{name}</h1>
              <span
                className={`presence presence-lg${dmUser?.online ? " online" : ""}`}
              />
              <span className="ch-topic">
                {dmUser?.online ? "Active now" : "Away"}
              </span>
            </div>
          ) : (
            <div className="ch-title">
              <span className="ch-glyph">
                {kind === "private" ? (
                  <LockIcon />
                ) : isExternal ? (
                  <GlobeIcon size={16} />
                ) : (
                  <HashIcon size={16} />
                )}
              </span>
              <h1>{name}</h1>
              {isExternal && (
                <span className="ext-pill" title="People outside your workspace are in this chat">
                  <GlobeIcon size={12} />
                  <span>Shared externally</span>
                </span>
              )}
              <TopicControl
                channelId={channelId}
                topic={info?.topic ?? null}
                canEdit={canManage}
              />
            </div>
          )}
          {!isDm && memberCount !== null && (
            <div className="ch-members-wrap">
              {isExternal && externalPeople.length > 0 && (
                <div className="avatar-stack" title={externalStackTitle}>
                  {externalPeople.slice(0, 5).map((m) => (
                    <Avatar
                      key={m.userId}
                      name={m.name}
                      imageUrl={m.imageUrl}
                      size={22}
                    />
                  ))}
                  {externalPeople.length > 5 && (
                    <span className="avatar-stack-more">
                      +{externalPeople.length - 5}
                    </span>
                  )}
                </div>
              )}
              {isExternal && canManage && info && (
                <button
                  className="ch-share"
                  title="Copy the share link"
                  onClick={() => setShareOpen(true)}
                >
                  <LinkIcon />
                  <span>Share link</span>
                </button>
              )}
              <CopyChannelIdButton channelId={channelId} />
              <button
                className={`ch-members${membersOpen ? " open" : ""}`}
                title="View members"
                aria-expanded={membersOpen}
                onClick={() => setMembersOpen((v) => !v)}
              >
                <PeopleIcon />
                <span>{memberCount}</span>
              </button>
              {membersOpen && (
                <MembersPopover
                  channelId={channelId}
                  channelName={kind === "dm" ? name : `#${name}`}
                  onClose={() => setMembersOpen(false)}
                />
              )}
            </div>
          )}
        </header>

        <MessageList
          channelId={channelId}
          channelName={name}
          isDm={isDm}
          isExternal={isExternal}
          canShare={isExternal && canManage}
          onShare={() => setShareOpen(true)}
          onOpenThread={setThreadId}
          scrollerRef={scrollerRef}
        />

        <TypingLine channelId={channelId} />
        <Composer
          channelId={channelId}
          workspaceId={workspaceId}
          placeholder={`Message ${composerTarget}`}
          onSent={() => scrollerRef.current()}
        />
      </div>

      {threadId && (
        <ThreadPanel
          parentId={threadId}
          channelId={channelId}
          workspaceId={workspaceId}
          channelName={isDm ? name : `#${name}`}
          onClose={() => setThreadId(null)}
        />
      )}

      {shareOpen && info && (
        <ShareLinkModal
          workspaceId={info.workspaceId}
          channelId={channelId}
          channelName={name}
          onClose={() => setShareOpen(false)}
        />
      )}
    </main>
  );
}

/**
 * Copyable share link for an external chat. The backend hands back the same
 * stable token every time, so this is safe to reopen whenever. "Regenerate"
 * revokes the old token (new joins stop) and mints a fresh link — people who
 * already joined keep their access.
 */
function ShareLinkModal({
  workspaceId,
  channelId,
  channelName,
  onClose,
}: {
  workspaceId: Id<"workspaces">;
  channelId: Id<"channels">;
  channelName: string;
  onClose: () => void;
}) {
  const createInvite = useMutation(api.invites.create);
  const regenerateInvite = useMutation(api.invites.regenerate);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [regenerated, setRegenerated] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    createInvite({ workspaceId, channelId })
      .then((token) => {
        if (!cancelled)
          setLink(
            `${window.location.origin}${import.meta.env.BASE_URL}invite/${token}`
          );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [createInvite, workspaceId, channelId]);

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable — the input is selectable
    }
  }

  async function regenerate() {
    if (busy) return;
    setBusy(true);
    try {
      const token = await regenerateInvite({ workspaceId, channelId });
      setLink(
        `${window.location.origin}${import.meta.env.BASE_URL}invite/${token}`
      );
      setRegenerated(true);
      setConfirmRegen(false);
      setCopied(false);
    } catch {
      /* keep the old link on screen */
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Share #${channelName}`} onClose={onClose}>
      <p className="modal-sub">
        Anyone with this link joins <strong>this chat only</strong> — they
        won&rsquo;t see the rest of your workspace. One link covers their whole
        team.
      </p>
      <div className="invite-row">
        <input
          className="input"
          readOnly
          value={link ?? "Generating link…"}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button className="btn btn-copy" onClick={() => void copy()} disabled={!link}>
          <CopyIcon />
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      {regenerated && (
        <p className="regen-done" role="status">
          <CheckIcon size={13} />
          <span>New link created — the old link no longer works.</span>
        </p>
      )}
      <div className="regen-row">
        {confirmRegen ? (
          <>
            <span className="regen-warn">
              The current link stops working. People already in the chat keep
              access.
            </span>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => setConfirmRegen(false)}
              disabled={busy}
            >
              Keep it
            </button>
            <button
              className="btn btn-sm btn-danger"
              onClick={() => void regenerate()}
              disabled={busy}
            >
              {busy ? "Regenerating…" : "Regenerate"}
            </button>
          </>
        ) : (
          <button
            className="btn-regen"
            onClick={() => setConfirmRegen(true)}
            disabled={!link}
            title="Revoke this link and create a new one"
          >
            <RefreshIcon />
            <span>Regenerate link</span>
          </button>
        )}
      </div>
    </Modal>
  );
}

/* ================= Channel header extras ================= */

/**
 * Copy this channel's ID — what bots post to. Lives in the header so the ID
 * is findable long after the create-bot modal is gone.
 */
function CopyChannelIdButton({ channelId }: { channelId: Id<"channels"> }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="icon-btn ch-copy-id"
      title="Copy channel ID (for bots and the API)"
      aria-label="Copy channel ID"
      onClick={() => {
        navigator.clipboard
          .writeText(channelId)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          })
          .catch(() => {});
      }}
    >
      {copied ? <CheckIcon size={13} /> : <CopyIcon />}
    </button>
  );
}

function TopicControl({
  channelId,
  topic,
  canEdit,
}: {
  channelId: Id<"channels">;
  topic: string | null;
  canEdit: boolean;
}) {
  const setTopic = useMutation(api.channels.setTopic);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  function start() {
    if (!canEdit) return;
    setDraft(topic ?? "");
    setEditing(true);
  }

  async function save() {
    setEditing(false);
    const clean = draft.trim();
    if (clean === (topic ?? "")) return;
    try {
      await setTopic({ channelId, topic: clean });
    } catch {
      /* keep old topic */
    }
  }

  if (editing) {
    return (
      <input
        className="ch-topic-input"
        value={draft}
        placeholder="Add a topic"
        maxLength={120}
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
          else if (e.key === "Escape") setEditing(false);
        }}
      />
    );
  }
  if (topic) {
    return canEdit ? (
      <button
        className="ch-topic ch-topic-btn"
        title="Edit topic"
        onClick={start}
      >
        {topic}
      </button>
    ) : (
      <span className="ch-topic" title={topic}>
        {topic}
      </span>
    );
  }
  if (!canEdit) return null;
  return (
    <button className="ch-topic-add" onClick={start}>
      <PlusIcon />
      <span>Add a topic</span>
    </button>
  );
}

function MembersPopover({
  channelId,
  channelName,
  onClose,
}: {
  channelId: Id<"channels">;
  channelName: string;
  onClose: () => void;
}) {
  const members = useQuery(api.channels.members, { channelId });
  const removeGuest = useMutation(api.channels.removeGuest);
  const [confirmRemove, setConfirmRemove] = useState<Id<"users"> | null>(null);
  const [removing, setRemoving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  async function doRemove(userId: Id<"users">) {
    if (removing) return;
    setRemoving(true);
    try {
      await removeGuest({ channelId, userId });
      setConfirmRemove(null);
    } catch {
      /* row stays; server said no */
    } finally {
      setRemoving(false);
    }
  }

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    // Defer so the opening click doesn't immediately close it.
    const t = setTimeout(() => {
      document.addEventListener("mousedown", onDown);
      document.addEventListener("keydown", onKey);
    }, 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div className="members-pop" ref={ref} role="dialog" aria-label="Members">
      <div className="members-pop-head">
        <span>Members of {channelName}</span>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      <div className="members-pop-list">
        {members === undefined ? (
          <div className="msg-loading">
            <div className="spinner spinner-sm" />
          </div>
        ) : (
          members.map((m) => (
            <div className="members-pop-row" key={m.userId}>
              <Avatar
                name={m.name}
                imageUrl={m.imageUrl}
                emoji={m.isBot ? m.avatarEmoji ?? "🤖" : null}
                size={26}
              />
              <span className="members-pop-name">{m.name}</span>
              {m.isBot ? (
                <span className="bot-tag">BOT</span>
              ) : (
                <span
                  className={`presence${m.online ? " online" : ""}`}
                  title={m.online ? "Active now" : "Away"}
                />
              )}
              {m.badge ? (
                <span
                  className="ext-tag"
                  title={
                    m.external
                      ? "Outside your workspace — sees only this chat"
                      : `Member of ${m.badge}`
                  }
                >
                  {m.badge}
                </span>
              ) : m.role === "owner" ? (
                <span className="members-pop-role">{m.role}</span>
              ) : null}
              {m.removable &&
                (confirmRemove === m.userId ? (
                  <span className="members-pop-confirm">
                    <button
                      className="btn btn-sm btn-danger"
                      disabled={removing}
                      onClick={() => void doRemove(m.userId)}
                    >
                      {removing ? "Removing…" : "Remove"}
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      disabled={removing}
                      onClick={() => setConfirmRemove(null)}
                    >
                      Keep
                    </button>
                  </span>
                ) : (
                  <button
                    className="icon-btn danger members-pop-remove"
                    title={`Remove ${m.name} from this chat`}
                    aria-label={`Remove ${m.name} from this chat`}
                    onClick={() => setConfirmRemove(m.userId)}
                  >
                    <CloseIcon />
                  </button>
                ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* ================= Message list ================= */

function MessageList({
  channelId,
  channelName,
  isDm,
  isExternal = false,
  canShare = false,
  onShare,
  onOpenThread,
  scrollerRef,
}: {
  channelId: Id<"channels">;
  channelName: string;
  isDm: boolean;
  isExternal?: boolean;
  canShare?: boolean;
  onShare?: () => void;
  onOpenThread: (id: Id<"messages">) => void;
  scrollerRef: MutableRefObject<() => void>;
}) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.messages.list,
    { channelId },
    { initialNumItems: 50 }
  );
  const markRead = useMutation(api.channels.markRead);

  const messages = useMemo(() => [...results].reverse(), [results]);

  const containerRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const restoreRef = useRef<number | null>(null);
  const loadingMoreRef = useRef(false);

  scrollerRef.current = () => {
    pinnedRef.current = true;
    const el = containerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  function onScroll() {
    const el = containerRef.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
    if (
      el.scrollTop < 120 &&
      status === "CanLoadMore" &&
      !loadingMoreRef.current
    ) {
      loadingMoreRef.current = true;
      restoreRef.current = el.scrollHeight - el.scrollTop;
      loadMore(40);
    }
  }

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (restoreRef.current !== null && status !== "LoadingMore") {
      el.scrollTop = el.scrollHeight - restoreRef.current;
      restoreRef.current = null;
      loadingMoreRef.current = false;
    } else if (pinnedRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, status]);

  // Mark read on entry, on new activity while focused, and when focus returns.
  const latestTime = messages.length
    ? messages[messages.length - 1]._creationTime
    : 0;
  useEffect(() => {
    const mark = () => {
      if (document.hasFocus()) markRead({ channelId }).catch(() => {});
    };
    mark();
    window.addEventListener("focus", mark);
    return () => window.removeEventListener("focus", mark);
  }, [channelId, latestTime, markRead]);

  const rows: ReactNode[] = [];
  let prev: Msg | null = null;
  for (const m of messages) {
    const day = new Date(m._creationTime).toDateString();
    const prevDay = prev ? new Date(prev._creationTime).toDateString() : null;
    if (day !== prevDay) {
      rows.push(
        <div className="day-divider" key={`day-${day}`}>
          <span className="day-line" />
          <span className="day-pill">{dayLabel(m._creationTime)}</span>
          <span className="day-line" />
        </div>
      );
    }
    const grouped =
      prev !== null &&
      day === prevDay &&
      prev.authorId === m.authorId &&
      !m.system &&
      !prev.system &&
      !prev.deleted &&
      m._creationTime - prev._creationTime < GROUP_WINDOW_MS;
    rows.push(
      <MessageRow
        key={m._id}
        m={m}
        grouped={grouped}
        onOpenThread={() => onOpenThread(m.parentId ?? m._id)}
      />
    );
    prev = m;
  }

  const emptyLoaded = status === "Exhausted" && messages.length === 0;

  return (
    <div className="msg-scroll" ref={containerRef} onScroll={onScroll}>
      {status === "LoadingFirstPage" ? (
        <div className="msg-loading">
          <div className="spinner" />
        </div>
      ) : emptyLoaded ? (
        <div className="empty-state">
          <div className="empty-icon">
            {isDm ? (
              <ThreadIcon />
            ) : isExternal ? (
              <GlobeIcon size={22} />
            ) : (
              <HashIcon size={22} />
            )}
          </div>
          {canShare ? (
            <>
              <h2>Share the link with your client</h2>
              <p>
                Their whole team can join #{channelName} with one link —
                they&rsquo;ll see this chat and nothing else.
              </p>
              <button className="btn empty-cta" onClick={onShare}>
                <LinkIcon />
                <span>Copy share link</span>
              </button>
            </>
          ) : (
            <>
              <h2>
                {isDm
                  ? `This is your conversation with ${channelName}`
                  : `This is the very beginning of #${channelName}`}
              </h2>
              <p>
                {isDm
                  ? "Messages here are private between the two of you."
                  : isExternal
                    ? "Everyone here — your team and theirs — sees these messages instantly."
                    : "Send the first message to start the conversation."}
              </p>
            </>
          )}
        </div>
      ) : (
        <>
          {status === "Exhausted" && (
            <div className="history-start">
              <h3>{isDm ? channelName : `#${channelName}`}</h3>
              <p>
                {isDm
                  ? "This is the start of your conversation."
                  : "This is the start of the channel."}
              </p>
            </div>
          )}
          {status === "LoadingMore" && (
            <div className="msg-loading-more">
              <div className="spinner spinner-sm" />
            </div>
          )}
          {rows}
        </>
      )}
    </div>
  );
}

/* ================= Message row ================= */

export function MessageRow({
  m,
  grouped,
  onOpenThread,
  inThread = false,
}: {
  m: Msg;
  grouped: boolean;
  onOpenThread?: () => void;
  inThread?: boolean;
}) {
  const toggleReaction = useMutation(api.reactions.toggle);
  const removeMessage = useMutation(api.messages.remove);
  const editMessage = useMutation(api.messages.edit);
  // Shared subscription (also used by the page shell) — lets my own
  // @-mentions render with the stronger "that's you" tint.
  const me = useQuery(api.users.me);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.text);

  if (m.system) {
    return (
      <div className="msg-system">
        <span>{m.text}</span>
        <span className="msg-system-time">{shortTime(m._creationTime)}</span>
      </div>
    );
  }

  async function saveEdit() {
    const t = draft.trim();
    if (!t || t === m.text) {
      setEditing(false);
      setDraft(m.text);
      return;
    }
    try {
      await editMessage({ messageId: m._id, text: t });
    } catch {
      /* keep editing state closed either way */
    }
    setEditing(false);
  }

  const isImage = !!m.fileType && m.fileType.startsWith("image/");

  return (
    <div className={`msg${grouped ? " grouped" : ""}`}>
      <div className="msg-gutter">
        {grouped ? (
          <span className="msg-hover-time" title={shortTime(m._creationTime)}>
            {new Date(m._creationTime)
              .toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
              .replace(/\s?[AP]M$/i, "")}
          </span>
        ) : (
          <Avatar
            name={m.author.name}
            imageUrl={m.author.imageUrl}
            emoji={m.author.isBot ? m.author.avatarEmoji ?? "🤖" : null}
            size={36}
          />
        )}
      </div>

      <div className="msg-body">
        {!grouped && (
          <div className="msg-meta">
            <span className="msg-author">{m.author.name}</span>
            {m.author.isBot && <span className="bot-tag">BOT</span>}
            <span className="msg-time">{shortTime(m._creationTime)}</span>
          </div>
        )}

        {m.deleted ? (
          <div className="msg-deleted">This message was deleted</div>
        ) : editing ? (
          <div className="edit-box">
            <textarea
              className="edit-input"
              value={draft}
              autoFocus
              rows={2}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void saveEdit();
                } else if (e.key === "Escape") {
                  setEditing(false);
                  setDraft(m.text);
                }
              }}
            />
            <div className="edit-actions">
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setEditing(false);
                  setDraft(m.text);
                }}
              >
                Cancel
              </button>
              <button className="btn btn-sm" onClick={() => void saveEdit()}>
                Save
              </button>
            </div>
          </div>
        ) : (
          <>
            {m.text && (
              <div className="msg-text">
                {renderMarkdown(m.text, me?._id ?? null)}
                {m.editedAt !== undefined && (
                  <span className="edited">(edited)</span>
                )}
              </div>
            )}
            {m.fileUrl &&
              (isImage ? (
                <div className="msg-img-wrap">
                  <a
                    className="msg-img-link"
                    href={m.fileUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    <img
                      className="msg-img"
                      src={m.fileUrl}
                      alt={m.fileName ?? "attachment"}
                      loading="lazy"
                    />
                  </a>
                  {(m.fileName || m.fileSize !== undefined) && (
                    <span className="msg-img-caption">
                      <span className="msg-img-caption-name">
                        {m.fileName ?? "Image"}
                      </span>
                      {m.fileSize !== undefined && (
                        <span className="msg-img-caption-size">
                          {formatBytes(m.fileSize)}
                        </span>
                      )}
                      <a
                        className="icon-btn msg-img-dl"
                        href={m.fileUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        download={m.fileName ?? true}
                        title="Download"
                        aria-label="Download image"
                      >
                        <DownloadIcon size={13} />
                      </a>
                    </span>
                  )}
                </div>
              ) : (
                <FileCard
                  url={m.fileUrl}
                  name={m.fileName ?? "Attachment"}
                  type={m.fileType ?? null}
                  size={m.fileSize}
                />
              ))}
            {m.reactions.length > 0 && (
              <div className="react-row">
                {m.reactions.map((r) => (
                  <button
                    key={r.emoji}
                    className={`react-pill${r.mine ? " mine" : ""}`}
                    title={r.users.join(", ")}
                    onClick={() =>
                      toggleReaction({
                        messageId: m._id,
                        emoji: r.emoji,
                      }).catch(() => {})
                    }
                  >
                    <span>{r.emoji}</span>
                    <span className="react-count">{r.count}</span>
                  </button>
                ))}
              </div>
            )}
            {!inThread && m.replyCount > 0 && (
              <button className="reply-pill" onClick={onOpenThread}>
                <ThreadIcon />
                <span>
                  {m.replyCount} {m.replyCount === 1 ? "reply" : "replies"}
                </span>
              </button>
            )}
          </>
        )}
      </div>

      {!m.deleted && !editing && (
        <div className={`msg-actions${pickerOpen ? " open" : ""}`}>
          {pickerOpen && (
            <EmojiPicker
              onClose={() => setPickerOpen(false)}
              onPick={(emoji) => {
                toggleReaction({ messageId: m._id, emoji }).catch(() => {});
                setPickerOpen(false);
              }}
            />
          )}
          <button
            className="icon-btn"
            title="Add reaction"
            onClick={() => setPickerOpen((v) => !v)}
          >
            <EmojiPlusIcon />
          </button>
          {!inThread && (
            <button
              className="icon-btn"
              title="Reply in thread"
              onClick={onOpenThread}
            >
              <ThreadIcon />
            </button>
          )}
          {m.mine && m.text && (
            <button
              className="icon-btn"
              title="Edit"
              onClick={() => {
                setDraft(m.text);
                setEditing(true);
              }}
            >
              <PencilIcon />
            </button>
          )}
          {m.mine && (
            <button
              className="icon-btn danger"
              title="Delete"
              onClick={() => removeMessage({ messageId: m._id }).catch(() => {})}
            >
              <TrashIcon />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ================= Attachment card ================= */

const TEXT_PREVIEW_MAX_BYTES = 100_000;
const TEXT_PREVIEW_MAX_CHARS = 1200;

/**
 * Non-image attachment: kind tile + name + size with a download affordance.
 * Small text-ish files (txt/md/csv/json/…) get an inline snippet preview.
 */
function FileCard({
  url,
  name,
  type,
  size,
}: {
  url: string;
  name: string;
  type: string | null;
  size?: number;
}) {
  const textish =
    isTextLike(type, name) &&
    (size === undefined || size <= TEXT_PREVIEW_MAX_BYTES);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!textish) return;
    let cancelled = false;
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error("fetch"))))
      .then((t) => {
        if (!cancelled && t.trim())
          setPreview(t.slice(0, TEXT_PREVIEW_MAX_CHARS + 1));
      })
      .catch(() => {
        /* no preview — the card still works */
      });
    return () => {
      cancelled = true;
    };
  }, [url, textish]);

  const sub = [fileKindLabel(name, type), size !== undefined ? formatBytes(size) : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="file-card">
      <div className="file-card-row">
        <span className="file-card-kind" aria-hidden="true">
          {fileKindLabel(name, type)}
        </span>
        <span className="file-card-meta">
          <span className="file-card-name" title={name}>
            {name}
          </span>
          <span className="file-card-sub">{sub}</span>
        </span>
        <a
          className="icon-btn file-card-dl"
          href={url}
          target="_blank"
          rel="noreferrer noopener"
          download={name}
          title="Download"
          aria-label={`Download ${name}`}
        >
          <DownloadIcon />
        </a>
      </div>
      {preview !== null && (
        <pre className="file-card-preview">
          {preview.slice(0, TEXT_PREVIEW_MAX_CHARS)}
          {preview.length > TEXT_PREVIEW_MAX_CHARS ? "…" : ""}
        </pre>
      )}
    </div>
  );
}

/* ================= Thread panel ================= */

function ThreadPanel({
  parentId,
  channelId,
  workspaceId,
  channelName,
  onClose,
}: {
  parentId: Id<"messages">;
  channelId: Id<"channels">;
  workspaceId?: Id<"workspaces">;
  channelName: string;
  onClose: () => void;
}) {
  const thread = useQuery(api.messages.listThread, { parentId });
  const scrollRef = useRef<HTMLDivElement>(null);
  const replyCount = thread?.replies.length ?? 0;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [replyCount]);

  return (
    <section className="thread">
      <header className="thread-head">
        <div>
          <h2>Thread</h2>
          <span className="thread-sub">{channelName}</span>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close thread">
          <CloseIcon />
        </button>
      </header>
      <div className="thread-scroll" ref={scrollRef}>
        {thread === undefined || thread === null ? (
          // null = access went away (e.g. removed from the chat mid-thread)
          <div className="msg-loading">
            <div className="spinner spinner-sm" />
          </div>
        ) : (
          <>
            <MessageRow m={thread.parent} grouped={false} inThread />
            {thread.replies.length > 0 && (
              <div className="thread-divider">
                <span>
                  {thread.replies.length}{" "}
                  {thread.replies.length === 1 ? "reply" : "replies"}
                </span>
                <span className="day-line" />
              </div>
            )}
            {thread.replies.map((r, i) => {
              const prev = i > 0 ? thread.replies[i - 1] : null;
              const grouped =
                prev !== null &&
                prev.authorId === r.authorId &&
                !prev.deleted &&
                r._creationTime - prev._creationTime < GROUP_WINDOW_MS;
              return <MessageRow key={r._id} m={r} grouped={grouped} inThread />;
            })}
          </>
        )}
      </div>
      <Composer
        channelId={channelId}
        workspaceId={workspaceId}
        parentId={parentId}
        placeholder="Reply in thread"
        compact
      />
    </section>
  );
}

/* ================= Typing indicator ================= */

function TypingLine({ channelId }: { channelId: Id<"channels"> }) {
  const typers = useQuery(api.typing.list, { channelId });
  const [visible, setVisible] = useState<string[]>([]);
  const namesKey = (typers ?? []).join("|");

  useEffect(() => {
    const names = namesKey ? namesKey.split("|") : [];
    setVisible(names);
    if (names.length > 0) {
      // typing.list can go stale (no db change re-runs it), so time out locally
      const t = setTimeout(() => setVisible([]), 5000);
      return () => clearTimeout(t);
    }
  }, [namesKey]);

  let label = "";
  if (visible.length === 1) label = `${visible[0]} is typing…`;
  else if (visible.length === 2)
    label = `${visible[0]} and ${visible[1]} are typing…`;
  else if (visible.length > 2) label = "Several people are typing…";

  return (
    <div className="typing-line" aria-live="polite">
      {label && (
        <>
          <span className="typing-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {label}
        </>
      )}
    </div>
  );
}

/* ================= Composer ================= */

type PendingFile = {
  file: File;
  previewUrl: string | null; // object URL for image thumbnails
  status: "uploading" | "ready" | "error";
};

/**
 * Where an @-mention is being typed: `start` is the index of the "@" in the
 * draft, `query` the text between it and the caret. Null when the caret
 * isn't inside a candidate mention.
 */
function findMentionContext(
  value: string,
  caret: number
): { start: number; query: string } | null {
  const upto = value.slice(0, caret);
  const at = upto.lastIndexOf("@");
  if (at === -1) return null;
  // "@" must start the draft or follow whitespace / an opening bracket —
  // email addresses and mid-word @s never trigger the picker.
  if (at > 0 && !/[\s([{'"]/.test(upto[at - 1])) return null;
  const query = upto.slice(at + 1);
  if (query.length > 30) return null;
  if (/[\n@[\]()`]/.test(query)) return null;
  if (/^\s/.test(query)) return null; // "@ " reads as punctuation, not a mention
  return { start: at, query };
}

function Composer({
  channelId,
  workspaceId,
  parentId,
  placeholder,
  compact = false,
  onSent,
}: {
  channelId: Id<"channels">;
  workspaceId?: Id<"workspaces">;
  parentId?: Id<"messages">;
  placeholder: string;
  compact?: boolean;
  onSent?: () => void;
}) {
  const send = useMutation(api.messages.send);
  const typingSet = useMutation(api.typing.set);
  const typingClear = useMutation(api.typing.clear);
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);

  const [text, setText] = useState("");
  const [pending, setPending] = useState<PendingFile | null>(null);
  const [sending, setSending] = useState(false);
  // ---- @-mention autocomplete ----
  // Shares the page-level subscription; for guests the server already scopes
  // this to people from their own chats.
  const mentionables = useQuery(
    api.workspaces.members,
    workspaceId ? { workspaceId } : "skip"
  );
  const [mention, setMention] = useState<{ start: number; query: string } | null>(
    null
  );
  const [mentionSel, setMentionSel] = useState(0);
  // "@" position the user Escape'd out of — don't reopen until it changes.
  const mentionDismissedAtRef = useRef<number | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastTypingRef = useRef(0);
  const typedRef = useRef(false);
  // Upload runs in the background the moment a file is picked; Enter awaits it.
  const uploadRef = useRef<{
    controller: AbortController;
    promise: Promise<Id<"_storage">>;
  } | null>(null);

  // Clear my typing indicator when leaving the channel mid-draft.
  useEffect(() => {
    return () => {
      if (typedRef.current) typingClear({ channelId }).catch(() => {});
    };
  }, [channelId, typingClear]);

  // Don't leak object URLs when the composer unmounts mid-draft.
  useEffect(() => {
    return () => {
      uploadRef.current?.controller.abort();
      setPending((p) => {
        if (p?.previewUrl) URL.revokeObjectURL(p.previewUrl);
        return null;
      });
    };
  }, [channelId]);

  function autosize() {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 180) + "px";
  }

  /** Re-derive the mention context from the draft + caret position. */
  function refreshMention(value: string, caret: number) {
    const m = findMentionContext(value, caret);
    if (m === null) {
      mentionDismissedAtRef.current = null;
      setMention(null);
      return;
    }
    if (mentionDismissedAtRef.current === m.start) {
      setMention(null);
      return;
    }
    mentionDismissedAtRef.current = null;
    setMention(m);
  }

  // The list refilters as the query changes — snap the highlight back to top.
  useEffect(() => {
    setMentionSel(0);
  }, [mention?.start, mention?.query]);

  const mentionMatches = useMemo(() => {
    if (mention === null || !mentionables) return [];
    const q = mention.query.trim().toLowerCase();
    return mentionables
      .filter((mem) => !q || mem.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 6);
  }, [mention, mentionables]);
  const mentionOpen = mention !== null && mentionMatches.length > 0;
  const mentionIndex = Math.min(mentionSel, mentionMatches.length - 1);

  /** Replace the "@partial" being typed with a stable @[Name](id) token. */
  function insertMention(member: { userId: Id<"users">; name: string }) {
    if (!mention) return;
    const caret = taRef.current?.selectionStart ?? text.length;
    const before = text.slice(0, mention.start);
    const after = text.slice(caret);
    const token = mentionToken(member.name, member.userId) + " ";
    setText(before + token + after);
    setMention(null);
    mentionDismissedAtRef.current = null;
    requestAnimationFrame(() => {
      const el = taRef.current;
      if (!el) return;
      const pos = before.length + token.length;
      el.focus();
      el.setSelectionRange(pos, pos);
      autosize();
    });
  }

  function onChange(e: ChangeEvent<HTMLTextAreaElement>) {
    const v = e.target.value;
    setText(v);
    autosize();
    refreshMention(v, e.target.selectionStart ?? v.length);
    if (v.trim()) {
      const now = Date.now();
      if (now - lastTypingRef.current > 2000) {
        lastTypingRef.current = now;
        typedRef.current = true;
        typingSet({ channelId }).catch(() => {});
      }
    } else if (typedRef.current) {
      typedRef.current = false;
      lastTypingRef.current = 0;
      typingClear({ channelId }).catch(() => {});
    }
  }

  function clearPending() {
    uploadRef.current?.controller.abort();
    uploadRef.current = null;
    setPending((p) => {
      if (p?.previewUrl) URL.revokeObjectURL(p.previewUrl);
      return null;
    });
  }

  function startUpload(file: File, previewUrl: string | null) {
    const controller = new AbortController();
    setPending({ file, previewUrl, status: "uploading" });
    const promise = (async () => {
      const url = await generateUploadUrl();
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Upload failed (${res.status})`);
      const { storageId } = (await res.json()) as {
        storageId: Id<"_storage">;
      };
      return storageId;
    })();
    uploadRef.current = { controller, promise };
    promise
      .then(() => {
        if (uploadRef.current?.controller === controller)
          setPending((p) => (p ? { ...p, status: "ready" } : p));
      })
      .catch(() => {
        if (uploadRef.current?.controller === controller)
          setPending((p) => (p ? { ...p, status: "error" } : p));
      });
  }

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || sending) return;
    clearPending(); // picking again replaces the previous attachment
    const previewUrl = file.type.startsWith("image/")
      ? URL.createObjectURL(file)
      : null;
    startUpload(file, previewUrl);
    // Keep the caret in the message box so a caption can be typed right away.
    taRef.current?.focus();
  }

  function doSend() {
    const el = taRef.current;
    // Read the DOM value, not React state: on rapid type+Enter the latest
    // keystrokes may not have round-tripped through a render yet.
    const raw = el ? el.value : text;
    const t = raw.trim();
    const attachment = pending;
    const upload = uploadRef.current;
    if (!t && (!attachment || attachment.status === "error")) return;
    if (attachment && attachment.status === "error") return; // retry or remove first
    // Attachment sends serialize (they share the pending chip + upload ref);
    // returning here leaves the draft untouched, so nothing is lost.
    if (attachment && sending) return;

    // Capture + clear SYNCHRONOUSLY, before any await. Clearing after the
    // network round trip raced with fast subsequent keystrokes: characters
    // typed during the in-flight send appended to the stale draft and were
    // then wiped by the late setText(""), dropping or truncating messages.
    setText("");
    if (el) el.value = ""; // beat any keystroke that lands before the re-render
    setMention(null);
    mentionDismissedAtRef.current = null;
    typedRef.current = false;
    lastTypingRef.current = 0;
    if (attachment) setSending(true);
    autosize();
    el?.focus(); // click-send moves focus to the button; bring it back

    void (async () => {
      try {
        let fileId: Id<"_storage"> | undefined;
        if (attachment && upload) {
          // Still uploading? Wait for it — nothing typed is ever dropped.
          fileId = await upload.promise;
        }
        await send({
          channelId,
          text: t,
          parentId,
          fileId,
          fileName: attachment?.file.name,
          fileType: attachment
            ? attachment.file.type || "application/octet-stream"
            : undefined,
          fileSize: attachment?.file.size,
        });
        if (attachment) {
          if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
          uploadRef.current = null;
          setPending(null);
        }
        onSent?.();
      } catch {
        // Send (or upload) failed — restore the captured draft (in front of
        // anything typed since) and keep the attachment chip.
        setPending((p) =>
          p && p.status === "uploading" ? { ...p, status: "error" } : p
        );
        setText((cur) => (cur ? `${raw} ${cur}` : raw));
        requestAnimationFrame(autosize);
      } finally {
        if (attachment) {
          setSending(false);
          taRef.current?.focus();
        }
      }
    })();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (mentionOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionSel((s) => (s + 1) % mentionMatches.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionSel(
          (s) => (s - 1 + mentionMatches.length) % mentionMatches.length
        );
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insertMention(mentionMatches[mentionIndex]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        mentionDismissedAtRef.current = mention?.start ?? null;
        setMention(null);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void doSend();
    }
  }

  const canSend =
    !sending &&
    (text.trim().length > 0 || (pending !== null && pending.status !== "error"));

  return (
    <div className={`composer${compact ? " compact" : ""}`}>
      {mentionOpen && (
        <div className="mention-pop" role="listbox" aria-label="Mention someone">
          <div className="mention-pop-head">People matching “@{mention?.query ?? ""}”</div>
          {mentionMatches.map((mem, i) => (
            <button
              key={mem.userId}
              type="button"
              role="option"
              aria-selected={i === mentionIndex}
              className={`mention-item${i === mentionIndex ? " selected" : ""}`}
              // mousedown (not click) so the textarea keeps focus + caret
              onMouseDown={(e) => {
                e.preventDefault();
                insertMention(mem);
              }}
              onMouseEnter={() => setMentionSel(i)}
            >
              <Avatar
                name={mem.name}
                imageUrl={mem.imageUrl}
                emoji={mem.isBot ? "🤖" : null}
                size={20}
              />
              <span className="mention-item-name">{mem.name}</span>
              {mem.isBot ? (
                <span className="bot-tag">BOT</span>
              ) : (
                <span
                  className={`presence${mem.online ? " online" : ""}`}
                  aria-hidden="true"
                />
              )}
            </button>
          ))}
        </div>
      )}
      <div className="composer-box">
        {pending && (
          <div className="attach-chip" data-status={pending.status}>
            {pending.previewUrl ? (
              <img
                className="attach-chip-thumb"
                src={pending.previewUrl}
                alt=""
              />
            ) : (
              <span className="attach-chip-kind">
                {fileKindLabel(pending.file.name, pending.file.type)}
              </span>
            )}
            <span className="attach-chip-meta">
              <span className="attach-chip-name" title={pending.file.name}>
                {pending.file.name}
              </span>
              <span className="attach-chip-sub">
                {pending.status === "uploading"
                  ? `Uploading… ${formatBytes(pending.file.size)}`
                  : pending.status === "error"
                    ? "Upload failed"
                    : formatBytes(pending.file.size)}
              </span>
            </span>
            {pending.status === "uploading" && (
              <span className="spinner spinner-xs" aria-label="Uploading" />
            )}
            {pending.status === "error" && (
              <button
                className="attach-chip-retry"
                onClick={() => startUpload(pending.file, pending.previewUrl)}
              >
                Retry
              </button>
            )}
            <button
              className="icon-btn attach-chip-x"
              title="Remove attachment"
              aria-label="Remove attachment"
              onClick={clearPending}
              disabled={sending}
            >
              <CloseIcon />
            </button>
          </div>
        )}
        <textarea
          ref={taRef}
          className="composer-input"
          rows={1}
          placeholder={pending ? "Add a caption (optional)" : placeholder}
          value={text}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onSelect={(e) =>
            refreshMention(
              e.currentTarget.value,
              e.currentTarget.selectionStart ?? e.currentTarget.value.length
            )
          }
        />
        <div className="composer-tools">
          <button
            className="icon-btn"
            title="Attach a file"
            disabled={sending}
            onClick={() => fileRef.current?.click()}
          >
            <PaperclipIcon />
          </button>
          <input
            ref={fileRef}
            type="file"
            className="visually-hidden"
            onChange={onFile}
            tabIndex={-1}
          />
          <button
            className={`send-btn${canSend ? " ready" : ""}`}
            title="Send"
            disabled={!canSend}
            onClick={() => void doSend()}
          >
            {sending ? <span className="spinner spinner-xs" /> : <SendIcon />}
          </button>
        </div>
      </div>
      {text.includes("\n") && (
        <div className="composer-hint" aria-hidden="true">
          <b>**bold**</b> <i>*italic*</i> <code>`code`</code>{" "}
          <span className="composer-hint-sep">·</span> Enter sends,
          Shift+Enter for a new line
        </div>
      )}
    </div>
  );
}
