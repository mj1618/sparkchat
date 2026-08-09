import {
  Component,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useMutation, usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import ChannelView from "./ChannelView";
import BotsPage from "./BotsPage";
import QuickSwitcher, { type SwitcherPick } from "./QuickSwitcher";
import UserMenu from "./UserMenu";
import { CreateWorkspaceForm } from "./Home";
import { textMentionsUserId } from "./markdown";
import {
  FullScreenLoader,
  Modal,
  SparkMark,
  BotIcon,
  HashIcon,
  LockIcon,
  GlobeIcon,
  PlusIcon,
  LinkIcon,
  CopyIcon,
  SearchIcon,
  initials,
} from "./ui";

type Channel = FunctionReturnType<
  typeof api.channels.listForWorkspace
>[number];

/**
 * Stable tile color for the workspace rail, derived from the workspace id so
 * two workspaces with the same initials never look identical. Hues are spread
 * around the wheel; saturation/lightness tuned to sit well on the dark rail.
 */
function workspaceTileColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 42% 38%)`;
}

/**
 * Route wrapper: if the viewer loses access to the whole workspace while
 * inside it (e.g. a revoked guest whose last shared chat was removed), the
 * workspace queries start throwing — show a calm access screen instead of
 * the generic crash card. Keyed by workspace so switching resets it.
 */
export default function WorkspacePage({ view }: { view?: "bots" } = {}) {
  const params = useParams();
  return (
    <WorkspaceErrorBoundary
      key={params.workspaceId}
      fallback={<WorkspaceAccessLost />}
    >
      <WorkspacePageInner view={view} />
    </WorkspaceErrorBoundary>
  );
}

/**
 * Calm landing for a viewer with no access to the workspace in the URL —
 * normally reached because workspaces.get returned null (e.g. a guest whose
 * last shared chat was revoked mid-session). The error boundary above is
 * only a belt-and-braces fallback now that access queries return null
 * instead of throwing.
 */
function WorkspaceAccessLost() {
  return (
    <div className="screen-center">
      <div className="error-card">
        <SparkMark size={36} />
        <h1>You no longer have access to this workspace</h1>
        <p>
          Your access may have been removed, or the link is out of date. If
          someone shared a chat with you, ask them for a fresh invite link.
        </p>
        <button
          className="btn"
          onClick={() => {
            window.location.href = import.meta.env.BASE_URL;
          }}
        >
          Go to your workspaces
        </button>
      </div>
    </div>
  );
}

class WorkspaceErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

function WorkspacePageInner({ view }: { view?: "bots" } = {}) {
  const params = useParams();
  const workspaceId = params.workspaceId as Id<"workspaces">;
  const channelId = params.channelId as Id<"channels"> | undefined;
  const navigate = useNavigate();

  const workspaces = useQuery(api.workspaces.listMine);
  const workspace = useQuery(api.workspaces.get, { workspaceId });
  const channels = useQuery(api.channels.listForWorkspace, { workspaceId });
  const members = useQuery(api.workspaces.members, { workspaceId });
  const me = useQuery(api.users.me);
  const openDm = useMutation(api.channels.openDm);

  const [modal, setModal] = useState<
    null | "create-channel" | "create-external" | "invite" | "create-workspace"
  >(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);

  // Cmd+K / Ctrl+K opens the quick switcher from anywhere.
  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSwitcherOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Remember where we are for next visit / workspace switching.
  useEffect(() => {
    localStorage.setItem("spark:lastWorkspace", workspaceId);
    if (channelId)
      localStorage.setItem(`spark:lastChannel:${workspaceId}`, channelId);
  }, [workspaceId, channelId]);

  // No channel in the URL: land on the remembered channel, else #general.
  useEffect(() => {
    if (view === "bots" || channelId || !channels) return;
    const saved = localStorage.getItem(`spark:lastChannel:${workspaceId}`);
    const target =
      channels.find((c) => c._id === saved) ??
      channels.find((c) => c.kind === "channel" && c.name === "general") ??
      channels[0];
    if (target) navigate(`/w/${workspaceId}/c/${target._id}`, { replace: true });
  }, [view, channelId, channels, workspaceId, navigate]);

  // Document title reflects total unread (excluding the channel on screen).
  const totalUnread = useMemo(
    () =>
      (channels ?? []).reduce(
        (n, c) => n + (c._id === channelId ? 0 : c.unreadCount),
        0
      ),
    [channels, channelId]
  );
  useEffect(() => {
    document.title =
      totalUnread > 0 ? `(${totalUnread}) Spark Chat` : "Spark Chat";
    return () => {
      document.title = "Spark Chat";
    };
  }, [totalUnread]);

  // null (as opposed to still-loading undefined) = the server says I can't
  // see this workspace — removed guest, revoked member, or a dead link.
  if (workspace === null) return <WorkspaceAccessLost />;
  if (!workspaces || !workspace || !channels || !members) {
    return <FullScreenLoader />;
  }

  const regularChannels = channels.filter(
    (c) => c.kind === "channel" || c.kind === "private"
  );
  const externalChannels = channels.filter((c) => c.kind === "external");
  const dms = channels.filter((c) => c.kind === "dm");
  const dmByUser = new Map(
    dms
      .filter((d) => d.dmOtherUser)
      .map((d) => [d.dmOtherUser!.userId, d] as const)
  );
  const dmTargets = members.filter((m) => !m.isBot);
  const isGuest = workspace.myRole === "guest";
  const activeChannel = channels.find((c) => c._id === channelId);
  // Guest sidebar title: the one chat they share, or a neutral plural.
  const guestTitle =
    externalChannels.length === 1
      ? `#${externalChannels[0].name}`
      : "Shared chats";

  async function openDmWith(otherUserId: Id<"users">) {
    const existing = dmByUser.get(otherUserId);
    if (existing) {
      navigate(`/w/${workspaceId}/c/${existing._id}`);
      return;
    }
    const chId = await openDm({ workspaceId, otherUserId });
    navigate(`/w/${workspaceId}/c/${chId}`);
  }

  return (
    <div className="app-grid">
      {/* ---- Workspace rail ---- */}
      <nav className="rail" aria-label="Workspaces">
        <div className="rail-logo" title="Spark Chat">
          <SparkMark size={28} />
        </div>
        {workspaces.map((w) => (
          <button
            key={w._id}
            className={`rail-ws${w._id === workspaceId ? " active" : ""}`}
            style={{ "--ws-tile": workspaceTileColor(w._id) } as CSSProperties}
            onClick={() => {
              if (w._id !== workspaceId) navigate(`/w/${w._id}`);
            }}
          >
            {initials(w.name)}
            <span className="rail-tip" role="tooltip">
              {w.name}
            </span>
          </button>
        ))}
        <button
          className="rail-add"
          title="Create a workspace"
          onClick={() => setModal("create-workspace")}
        >
          <PlusIcon />
        </button>
        <div className="rail-spacer" />
        <div className="rail-user">
          <UserMenu
            name={me?.name ?? "You"}
            email={me?.email}
            imageUrl={me?.imageUrl}
          />
        </div>
      </nav>

      {/* ---- Sidebar ---- */}
      <aside className="sb">
        <div className="sb-head">
          {isGuest ? (
            // Guests aren't workspace members — frame the sidebar around the
            // chat(s) shared with them, not the host org's workspace.
            <div className="sb-head-guest">
              <span className="sb-ws-name" title={guestTitle}>
                {guestTitle}
              </span>
              <span className="sb-ws-sub" title={`Shared by ${workspace.name}`}>
                Shared by {workspace.name}
              </span>
            </div>
          ) : (
            <span className="sb-ws-name" title={workspace.name}>
              {workspace.name}
            </span>
          )}
        </div>
        <button
          className="sb-search"
          onClick={() => setSwitcherOpen(true)}
          title="Search (⌘K)"
        >
          <SearchIcon />
          <span>{isGuest ? "Search" : `Search ${workspace.name}`}</span>
          <kbd>⌘K</kbd>
        </button>
        <div className="sb-scroll">
          {(regularChannels.length > 0 || !isGuest) && (
            <div className="sb-section">
              <div className="sb-section-head">
                <span>Channels</span>
                {!isGuest && (
                  <button
                    className="sb-section-add"
                    title="Add a channel"
                    onClick={() => setModal("create-channel")}
                  >
                    <PlusIcon />
                  </button>
                )}
              </div>
              {regularChannels.map((c) => (
                <SidebarChannel
                  key={c._id}
                  channel={c}
                  active={c._id === channelId}
                  myName={me?.name ?? null}
                  myId={me?._id ?? null}
                  onClick={() => navigate(`/w/${workspaceId}/c/${c._id}`)}
                />
              ))}
            </div>
          )}

          {(externalChannels.length > 0 || !isGuest) && (
            <div className="sb-section">
              <div className="sb-section-head">
                <span>External chats</span>
                {!isGuest && (
                  <button
                    className="sb-section-add"
                    title="New external chat"
                    onClick={() => setModal("create-external")}
                  >
                    <PlusIcon />
                  </button>
                )}
              </div>
              {externalChannels.map((c) => (
                <SidebarChannel
                  key={c._id}
                  channel={c}
                  active={c._id === channelId}
                  myName={me?.name ?? null}
                  myId={me?._id ?? null}
                  onClick={() => navigate(`/w/${workspaceId}/c/${c._id}`)}
                />
              ))}
              {externalChannels.length === 0 && !isGuest && (
                <button
                  className="sb-item sb-item-hint"
                  onClick={() => setModal("create-external")}
                >
                  <span className="sb-glyph">
                    <PlusIcon />
                  </span>
                  <span className="sb-name">Chat with a client</span>
                </button>
              )}
            </div>
          )}

          <div className="sb-section">
            <div className="sb-section-head">
              <span>Direct messages</span>
            </div>
            {dmTargets.map((m) => {
              const dm = dmByUser.get(m.userId);
              const active = dm !== undefined && dm._id === channelId;
              const unread = dm?.unreadCount ?? 0;
              const isMe = me !== null && me !== undefined && m.userId === me._id;
              return (
                <button
                  key={m.userId}
                  className={`sb-item${active ? " active" : ""}${
                    unread > 0 && !active ? " unread" : ""
                  }`}
                  onClick={() => void openDmWith(m.userId)}
                >
                  <span
                    className={`presence${m.online ? " online" : ""}`}
                    aria-hidden="true"
                  />
                  <span className="sb-name">
                    {m.name}
                    {isMe ? <span className="sb-you"> (you)</span> : null}
                  </span>
                  {unread > 0 && !active && (
                    <span className="badge">{unread}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        {!isGuest && (
          <div className="sb-tools">
            <button
              className={`sb-tool${view === "bots" ? " active" : ""}`}
              title="Manage bots and integrations for this workspace"
              onClick={() => navigate(`/w/${workspaceId}/bots`)}
            >
              <BotIcon size={15} />
              <span>Bots &amp; integrations</span>
            </button>
            <button className="sb-tool" onClick={() => setModal("invite")}>
              <LinkIcon />
              <span>Invite people</span>
            </button>
          </div>
        )}
      </aside>

      {/* ---- Main ---- */}
      {view === "bots" ? (
        <BotsPage
          workspaceId={workspaceId}
          workspaceName={workspace.name}
          channels={channels}
        />
      ) : channelId ? (
        activeChannel === undefined ? (
          <ChannelAccessDenied workspaceId={workspaceId} />
        ) : (
          <ChannelErrorBoundary
            key={channelId}
            fallback={<ChannelAccessDenied workspaceId={workspaceId} />}
          >
            <ChannelView
              channelId={channelId}
              summary={activeChannel}
              canManage={!isGuest}
            />
          </ChannelErrorBoundary>
        )
      ) : (
        <main className="main main-empty">
          {channels.length === 0 && (
            <div className="empty-state">
              <div className="empty-icon">
                <HashIcon size={22} />
              </div>
              <h2>No channels yet</h2>
              <p>Ask a teammate to share a channel with you.</p>
            </div>
          )}
        </main>
      )}

      {/* ---- Modals ---- */}
      {switcherOpen && (
        <QuickSwitcher
          workspaceId={workspaceId}
          channels={channels}
          members={members}
          meId={me?._id ?? null}
          isGuest={isGuest}
          onClose={() => setSwitcherOpen(false)}
          onPick={(pick: SwitcherPick) => {
            setSwitcherOpen(false);
            if (pick.type === "channel") {
              navigate(`/w/${workspaceId}/c/${pick.channelId}`);
            } else {
              void openDmWith(pick.userId);
            }
          }}
        />
      )}
      {modal === "create-channel" && (
        <CreateChannelModal
          workspaceId={workspaceId}
          onClose={() => setModal(null)}
          onCreated={(id) => {
            setModal(null);
            navigate(`/w/${workspaceId}/c/${id}`);
          }}
        />
      )}
      {modal === "create-external" && (
        <CreateExternalChatModal
          workspaceId={workspaceId}
          onClose={() => setModal(null)}
          onDone={(id) => {
            setModal(null);
            navigate(`/w/${workspaceId}/c/${id}`);
          }}
        />
      )}
      {modal === "invite" && (
        <InviteModal
          workspaceId={workspaceId}
          workspaceName={workspace.name}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "create-workspace" && (
        <Modal title="Create a workspace" onClose={() => setModal(null)}>
          <p className="modal-sub">
            Start a separate space with its own channels and members.
          </p>
          <CreateWorkspaceForm autoFocus onDone={() => setModal(null)} />
        </Modal>
      )}
    </div>
  );
}

/**
 * Shown instead of a channel the viewer can't read: the URL points at a
 * channel that isn't in their visible list (private, deleted, or they were
 * removed). Deliberately vague — it never confirms whether the channel
 * exists. A brief grace period avoids flashing during navigation races
 * (e.g. opening a channel created milliseconds ago).
 */
function ChannelAccessDenied({ workspaceId }: { workspaceId: Id<"workspaces"> }) {
  const navigate = useNavigate();
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSettled(true), 700);
    return () => clearTimeout(t);
  }, []);

  if (!settled) {
    return (
      <main className="main main-empty">
        <div className="msg-loading">
          <div className="spinner" />
        </div>
      </main>
    );
  }
  return (
    <main className="main main-empty">
      <div className="empty-state">
        <div className="empty-icon">
          <LockIcon />
        </div>
        <h2>You don&rsquo;t have access to this channel</h2>
        <p>
          It may be private, you may have been removed, or the link points to
          a channel that doesn&rsquo;t exist. If this is a shared chat, ask
          for a fresh invite link.
        </p>
        <button
          className="btn empty-cta"
          onClick={() => navigate(`/w/${workspaceId}`, { replace: true })}
        >
          Go to your workspace
        </button>
      </div>
    </main>
  );
}

/**
 * Catches live permission errors from an open channel's subscriptions — e.g.
 * a guest being removed mid-session — and swaps in the access-denied panel
 * instead of taking the whole app down.
 */
class ChannelErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function SidebarChannel({
  channel,
  active,
  myName,
  myId,
  onClick,
}: {
  channel: Channel;
  active: boolean;
  myName: string | null;
  myId: Id<"users"> | null;
  onClick: () => void;
}) {
  const unread = channel.unreadCount;

  // @-mention detection: peek at the newest messages only while the channel
  // actually has unreads (subscription is skipped otherwise, so the sidebar
  // stays cheap). Primary signal is the stable @[Name](userId) token the
  // composer inserts; plain-text "@Name" typed by hand still counts too.
  const probing = unread > 0 && !active && myName !== null;
  const probe = usePaginatedQuery(
    api.messages.list,
    probing ? { channelId: channel._id } : "skip",
    { initialNumItems: 15 }
  );
  const hasMention = useMemo(() => {
    if (!probing || myName === null) return false;
    const first = myName.trim().split(/\s+/)[0] ?? myName;
    const plainRe = new RegExp(
      `@(${escapeRegExp(myName.trim())}|${escapeRegExp(first)})(?![\\w])`,
      "i"
    );
    // probe.results is newest-first; only look at the unread window.
    let seen = 0;
    for (const m of probe.results) {
      if (m.mine || m.deleted || m.system) continue;
      if (myId !== null && textMentionsUserId(m.text, myId)) return true;
      if (plainRe.test(m.text)) return true;
      seen++;
      if (seen >= unread) break;
    }
    return false;
  }, [probing, myName, myId, probe.results, unread]);

  return (
    <button
      className={`sb-item${active ? " active" : ""}${
        unread > 0 && !active ? " unread" : ""
      }`}
      onClick={onClick}
    >
      <span className="sb-glyph">
        {channel.kind === "private" ? (
          <LockIcon />
        ) : channel.kind === "external" ? (
          <GlobeIcon />
        ) : (
          <HashIcon />
        )}
      </span>
      <span className="sb-name">{channel.name}</span>
      {unread > 0 && !active && (
        <span
          className={`badge${hasMention ? " badge-mention" : ""}`}
          title={hasMention ? "You were mentioned" : undefined}
        >
          {hasMention ? `@ ${unread}` : unread}
        </span>
      )}
    </button>
  );
}

function CreateChannelModal({
  workspaceId,
  onClose,
  onCreated,
}: {
  workspaceId: Id<"workspaces">;
  onClose: () => void;
  onCreated: (id: Id<"channels">) => void;
}) {
  const create = useMutation(api.channels.create);
  const [name, setName] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const id = await create({
        workspaceId,
        name,
        kind: isPrivate ? "private" : "channel",
      });
      onCreated(id);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Create a channel" onClose={onClose}>
      <p className="modal-sub">
        Channels are where your team talks about a topic — a project, a team,
        or anything else.
      </p>
      <form className="stack" onSubmit={submit}>
        <label className="field-label" htmlFor="ch-name">
          Name
        </label>
        <div className="input-hash">
          <span aria-hidden="true">#</span>
          <input
            id="ch-name"
            className="input"
            placeholder="e.g. marketing"
            value={name}
            maxLength={40}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={isPrivate}
            onChange={(e) => setIsPrivate(e.target.checked)}
          />
          <span>
            Make private <span className="muted">— only invited people can see it</span>
          </span>
        </label>
        <button className="btn" type="submit" disabled={!name.trim() || busy}>
          {busy ? "Creating…" : "Create channel"}
        </button>
      </form>
    </Modal>
  );
}

/**
 * Two-step "New external chat" flow: name it, then immediately get the one
 * link that loops the whole client team into just this chat.
 */
function CreateExternalChatModal({
  workspaceId,
  onClose,
  onDone,
}: {
  workspaceId: Id<"workspaces">;
  onClose: () => void;
  onDone: (id: Id<"channels">) => void;
}) {
  const createChannel = useMutation(api.channels.create);
  const createInvite = useMutation(api.invites.create);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{
    channelId: Id<"channels">;
    link: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const channelId = await createChannel({
        workspaceId,
        name,
        kind: "external",
      });
      const token = await createInvite({ workspaceId, channelId });
      setCreated({
        channelId,
        link: `${window.location.origin}${import.meta.env.BASE_URL}invite/${token}`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable — the input is selectable
    }
  }

  if (created) {
    return (
      <Modal title="Your external chat is ready" onClose={() => onDone(created.channelId)}>
        <p className="modal-sub">
          Send this link to your client. Anyone with it joins{" "}
          <strong>this chat only</strong> — they won&rsquo;t see the rest of
          your workspace.
        </p>
        <div className="invite-row">
          <input
            className="input"
            readOnly
            value={created.link}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button className="btn btn-copy" onClick={() => void copy()}>
            <CopyIcon />
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
        <p className="modal-footnote">
          One link covers their whole team — everyone who opens it lands in{" "}
          <strong>#{name.trim().toLowerCase().replace(/\s+/g, "-")}</strong> as
          a guest.
        </p>
        <button className="btn" onClick={() => onDone(created.channelId)}>
          Open the chat
        </button>
      </Modal>
    );
  }

  return (
    <Modal title="New external chat" onClose={onClose}>
      <p className="modal-sub">
        A shared chat for working with people outside your team — a client, a
        contractor, a partner. They&rsquo;ll see only this chat, never your
        other channels.
      </p>
      <form className="stack" onSubmit={submit}>
        <label className="field-label" htmlFor="ext-name">
          Name
        </label>
        <div className="input-hash">
          <span aria-hidden="true">
            <GlobeIcon />
          </span>
          <input
            id="ext-name"
            className="input"
            placeholder="e.g. hendersons-renovation"
            value={name}
            maxLength={40}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <button className="btn" type="submit" disabled={!name.trim() || busy}>
          {busy ? "Creating…" : "Create & get share link"}
        </button>
      </form>
    </Modal>
  );
}

function InviteModal({
  workspaceId,
  workspaceName,
  onClose,
}: {
  workspaceId: Id<"workspaces">;
  workspaceName: string;
  onClose: () => void;
}) {
  const createInvite = useMutation(api.invites.create);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    createInvite({ workspaceId })
      .then((token) => {
        if (!cancelled) {
          setLink(
            `${window.location.origin}${import.meta.env.BASE_URL}invite/${token}`
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [createInvite, workspaceId]);

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable — the input below is selectable
    }
  }

  return (
    <Modal title={`Invite people to ${workspaceName}`} onClose={onClose}>
      <p className="modal-sub">
        Anyone with this link can join <strong>{workspaceName}</strong> as a
        member. Share it in an email or text.
      </p>
      <div className="invite-row">
        <input
          className="input"
          readOnly
          value={link ?? "Generating link…"}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button className="btn btn-copy" onClick={copy} disabled={!link}>
          <CopyIcon />
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
    </Modal>
  );
}
