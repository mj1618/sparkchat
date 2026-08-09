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
  CloseIcon,
  CopyIcon,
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
  SendIcon,
  ThreadIcon,
  TrashIcon,
  dayLabel,
  shortTime,
} from "./ui";
import { renderMarkdown } from "./markdown";
import { EmojiPicker } from "./emoji";

type Msg = FunctionReturnType<typeof api.messages.list>["page"][number];
type ChannelSummary = FunctionReturnType<
  typeof api.channels.listForWorkspace
>[number];

const GROUP_WINDOW_MS = 5 * 60 * 1000;

export default function ChannelView({
  channelId,
  summary,
  workspaceMemberCount,
  canManage = true,
}: {
  channelId: Id<"channels">;
  summary: ChannelSummary | undefined;
  workspaceMemberCount: number;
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
  const isExternal = kind === "external";
  const memberCount =
    kind === "channel" ? workspaceMemberCount : info?.memberCount ?? null;
  const composerTarget = isDm ? name : `#${name}`;

  // External chats surface the client's people right in the header.
  const extMembers = useQuery(
    api.channels.members,
    isExternal ? { channelId } : "skip"
  );
  const externalPeople = (extMembers ?? []).filter((m) => m.external);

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
                <div
                  className="avatar-stack"
                  title={`External: ${externalPeople.map((m) => m.name).join(", ")}`}
                >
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
          placeholder={`Message ${composerTarget}`}
          onSent={() => scrollerRef.current()}
        />
      </div>

      {threadId && (
        <ThreadPanel
          parentId={threadId}
          channelId={channelId}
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
 * stable token every time, so this is safe to reopen whenever.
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
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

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
    </Modal>
  );
}

/* ================= Channel header extras ================= */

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
  const ref = useRef<HTMLDivElement>(null);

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
              {m.external ? (
                <span className="ext-tag">External</span>
              ) : m.role === "owner" ? (
                <span className="members-pop-role">{m.role}</span>
              ) : null}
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
                {renderMarkdown(m.text)}
                {m.editedAt !== undefined && (
                  <span className="edited">(edited)</span>
                )}
              </div>
            )}
            {m.fileUrl &&
              (isImage ? (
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
              ) : (
                <a
                  className="msg-file"
                  href={m.fileUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  download={m.fileName ?? true}
                >
                  <span className="msg-file-icon">
                    <PaperclipIcon />
                  </span>
                  <span className="msg-file-name">
                    {m.fileName ?? "Attachment"}
                  </span>
                </a>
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

/* ================= Thread panel ================= */

function ThreadPanel({
  parentId,
  channelId,
  channelName,
  onClose,
}: {
  parentId: Id<"messages">;
  channelId: Id<"channels">;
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
        {thread === undefined ? (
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

function Composer({
  channelId,
  parentId,
  placeholder,
  compact = false,
  onSent,
}: {
  channelId: Id<"channels">;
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
  const [uploading, setUploading] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastTypingRef = useRef(0);
  const typedRef = useRef(false);

  // Clear my typing indicator when leaving the channel mid-draft.
  useEffect(() => {
    return () => {
      if (typedRef.current) typingClear({ channelId }).catch(() => {});
    };
  }, [channelId, typingClear]);

  function autosize() {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 180) + "px";
  }

  function onChange(e: ChangeEvent<HTMLTextAreaElement>) {
    const v = e.target.value;
    setText(v);
    autosize();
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

  async function doSend() {
    const t = text.trim();
    if (!t || uploading) return;
    setText("");
    typedRef.current = false;
    lastTypingRef.current = 0;
    requestAnimationFrame(autosize);
    try {
      await send({ channelId, text: t, parentId });
      onSent?.();
    } catch {
      setText(t);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void doSend();
    }
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || uploading) return;
    setUploading(true);
    try {
      const url = await generateUploadUrl();
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      const { storageId } = (await res.json()) as {
        storageId: Id<"_storage">;
      };
      const caption = text.trim();
      setText("");
      requestAnimationFrame(autosize);
      await send({
        channelId,
        text: caption,
        parentId,
        fileId: storageId,
        fileName: file.name,
        fileType: file.type || "application/octet-stream",
      });
      onSent?.();
    } catch {
      /* upload failed — leave draft as-is */
    } finally {
      setUploading(false);
    }
  }

  const canSend = text.trim().length > 0 && !uploading;

  return (
    <div className={`composer${compact ? " compact" : ""}`}>
      <div className="composer-box">
        <textarea
          ref={taRef}
          className="composer-input"
          rows={1}
          placeholder={placeholder}
          value={text}
          onChange={onChange}
          onKeyDown={onKeyDown}
        />
        <div className="composer-tools">
          <button
            className="icon-btn"
            title="Attach a file"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? <span className="spinner spinner-xs" /> : <PaperclipIcon />}
          </button>
          <input
            ref={fileRef}
            type="file"
            className="visually-hidden"
            onChange={(e) => void onFile(e)}
            tabIndex={-1}
          />
          <button
            className={`send-btn${canSend ? " ready" : ""}`}
            title="Send"
            disabled={!canSend}
            onClick={() => void doSend()}
          >
            <SendIcon />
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
