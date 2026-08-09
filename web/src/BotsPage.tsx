import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  BotIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  GlobeIcon,
  HashIcon,
  LockIcon,
  Modal,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  Avatar,
  shortTime,
} from "./ui";
import { EmojiPicker } from "./emoji";

type Channel = FunctionReturnType<
  typeof api.channels.listForWorkspace
>[number];
type WorkspaceBot = FunctionReturnType<
  typeof api.bots.listForWorkspace
>[number];

/** Convex HTTP endpoints live on .convex.site (not .convex.cloud). */
const SITE_URL = (import.meta.env.VITE_CONVEX_URL as string).replace(
  ".convex.cloud",
  ".convex.site"
);

const DEFAULT_BOT_EMOJI = "🤖";

function channelGlyph(kind: string) {
  return kind === "private" ? (
    <LockIcon />
  ) : kind === "external" ? (
    <GlobeIcon />
  ) : (
    <HashIcon />
  );
}

/** Channels a bot can be installed into (no DMs; only ones I can access). */
function installableChannels(channels: Channel[]): Channel[] {
  return channels.filter(
    (c) => c.kind !== "dm" && (c.kind === "channel" || c.isMember)
  );
}

export default function BotsPage({
  workspaceId,
  workspaceName,
  channels,
}: {
  workspaceId: Id<"workspaces">;
  workspaceName: string;
  channels: Channel[];
}) {
  const bots = useQuery(api.bots.listForWorkspace, { workspaceId });
  const [creating, setCreating] = useState(false);

  return (
    <main className="main">
      <div className="ch-col">
        <header className="ch-head">
          <div className="ch-title">
            <span className="ch-glyph">
              <BotIcon size={16} />
            </span>
            <h1>Bots</h1>
            <span className="ch-topic">
              Post to {workspaceName} from scripts, servers, or Claude — one
              token, no app store
            </span>
          </div>
          <button className="btn btn-sm" onClick={() => setCreating(true)}>
            <PlusIcon />
            <span>Create a bot</span>
          </button>
        </header>

        <div className="bots-scroll">
          <div className="bots-wrap">
            {bots === undefined ? (
              <div className="msg-loading">
                <div className="spinner" />
              </div>
            ) : (
              <>
                {bots.map((bot) => (
                  <BotRow
                    key={bot._id}
                    bot={bot}
                    channels={channels}
                    workspaceId={workspaceId}
                  />
                ))}
                <button
                  className="bot-create-card"
                  onClick={() => setCreating(true)}
                >
                  <span className="bot-create-icon">
                    <BotIcon size={20} />
                  </span>
                  <span className="bot-create-text">
                    <strong>Create a bot</strong>
                    <span>
                      Name it, grab a token, paste one command — done. Works
                      with curl, webhooks, and Claude via MCP.
                    </span>
                  </span>
                  <span className="bot-create-cta">
                    <PlusIcon />
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {creating && (
        <CreateBotModal
          workspaceId={workspaceId}
          channels={channels}
          onClose={() => setCreating(false)}
        />
      )}
    </main>
  );
}

/* ================= Bot row ================= */

function BotRow({
  bot,
  channels,
  workspaceId,
}: {
  bot: WorkspaceBot;
  channels: Channel[];
  workspaceId: Id<"workspaces">;
}) {
  const install = useMutation(api.bots.installToChannel);
  const uninstall = useMutation(api.bots.uninstall);
  const rotateToken = useMutation(api.bots.regenerateToken);
  const deleteBot = useMutation(api.bots.remove);
  const navigate = useNavigate();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [rotatedToken, setRotatedToken] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  async function rotate() {
    if (
      rotating ||
      !window.confirm(
        `Rotate the token for ${bot.name}? The old token stops working immediately.`
      )
    )
      return;
    setRotating(true);
    try {
      const { apiToken } = await rotateToken({ botId: bot._id });
      setRotatedToken(apiToken);
    } catch {
      /* row keeps its old preview */
    } finally {
      setRotating(false);
    }
  }

  async function remove() {
    if (
      deleting ||
      !window.confirm(
        `Delete ${bot.name}? It will be removed from every channel and its token disabled. This cannot be undone.`
      )
    )
      return;
    setDeleting(true);
    try {
      await deleteBot({ botId: bot._id });
    } catch {
      setDeleting(false);
    }
  }

  const inChannelIds = new Set(bot.channels.map((c) => c.channelId));
  const addable = installableChannels(channels).filter(
    (c) => !inChannelIds.has(c._id)
  );

  useEffect(() => {
    if (!pickerOpen) return;
    function onDown(e: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node))
        setPickerOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setPickerOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [pickerOpen]);

  return (
    <div className="bot-row">
      <Avatar
        name={bot.name}
        emoji={bot.avatarEmoji ?? DEFAULT_BOT_EMOJI}
        size={40}
      />
      <div className="bot-row-main">
        <div className="bot-row-title">
          <span className="bot-row-name">{bot.name}</span>
          <span className="bot-tag">BOT</span>
          {bot.mine && <span className="bot-token-preview">{bot.tokenPreview}</span>}
          {bot.mine && (
            <span className="bot-row-actions">
              <button
                className="bot-action"
                disabled={rotating}
                title="Invalidate the current token and get a new one"
                onClick={() => void rotate()}
              >
                {rotating ? "Rotating…" : "Rotate token"}
              </button>
              <button
                className="bot-action danger"
                disabled={deleting}
                title="Remove from all channels and disable its token"
                onClick={() => void remove()}
              >
                <TrashIcon />
                <span>{deleting ? "Deleting…" : "Delete"}</span>
              </button>
            </span>
          )}
        </div>
        {bot.description && (
          <div className="bot-row-desc">{bot.description}</div>
        )}
        <div className="bot-chips">
          {bot.channels.map((c) => (
            <span className="bot-chip" key={c.channelId}>
              <button
                className="bot-chip-name"
                title={`Open #${c.name}`}
                onClick={() => navigate(`/w/${workspaceId}/c/${c.channelId}`)}
              >
                {channelGlyph(c.kind)}
                <span>{c.name}</span>
              </button>
              <button
                className="bot-chip-x"
                title={`Remove ${bot.name} from #${c.name}`}
                onClick={() =>
                  uninstall({ botId: bot._id, channelId: c.channelId }).catch(
                    () => {}
                  )
                }
              >
                <CloseIcon />
              </button>
            </span>
          ))}
          {bot.channels.length === 0 && (
            <span className="bot-chip-empty">Not in any channel yet</span>
          )}
          <div className="bot-add-wrap" ref={pickerRef}>
            <button
              className="bot-chip bot-chip-add"
              onClick={() => setPickerOpen((v) => !v)}
              disabled={addable.length === 0}
              title={
                addable.length === 0
                  ? "Already in every channel"
                  : "Add to channel"
              }
            >
              <PlusIcon />
              <span>Add to channel</span>
            </button>
            {pickerOpen && (
              <div className="bot-add-pop" role="menu">
                {addable.map((c) => (
                  <button
                    key={c._id}
                    className="bot-add-item"
                    onClick={() => {
                      setPickerOpen(false);
                      install({ botId: bot._id, channelId: c._id }).catch(
                        () => {}
                      );
                    }}
                  >
                    <span className="sb-glyph">{channelGlyph(c.kind)}</span>
                    <span>{c.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {bot.mine && <WebhookLine bot={bot} />}
      </div>

      {rotatedToken && (
        <Modal
          title="New API token"
          onClose={() => setRotatedToken(null)}
        >
          <p className="modal-sub">
            The old token stopped working the moment you rotated. This one is
            shown <strong>only once</strong> — copy it now.
          </p>
          <div className="token-row">
            <input
              className="input token-input"
              readOnly
              value={rotatedToken}
              onFocus={(e) => e.currentTarget.select()}
            />
            <CopyButton text={rotatedToken} />
          </div>
        </Modal>
      )}
    </div>
  );
}

/**
 * Webhook URL (editable in place) + last delivery status for a bot I own.
 * We POST every new message in the bot's channels to this URL; the status
 * shows whether the most recent delivery landed.
 */
function WebhookLine({ bot }: { bot: WorkspaceBot }) {
  const setWebhook = useMutation(api.bots.setWebhook);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const clean = draft.trim();
    try {
      await setWebhook({
        botId: bot._id,
        webhookUrl: clean || undefined,
      });
      setEditing(false);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    }
  }

  if (editing) {
    return (
      <div className="bot-hook-line">
        <span className="bot-hook-label">Webhook</span>
        <input
          className="input bot-hook-input"
          placeholder="https:// — we POST new messages here (empty to remove)"
          value={draft}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
            else if (e.key === "Escape") setEditing(false);
          }}
        />
        <button className="btn btn-sm" onClick={() => void save()}>
          Save
        </button>
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setEditing(false);
            setError(null);
          }}
        >
          Cancel
        </button>
        {error && <span className="form-error">{error}</span>}
      </div>
    );
  }

  return (
    <div className="bot-hook-line">
      <span className="bot-hook-label">Webhook</span>
      {bot.webhookUrl ? (
        <span className="bot-hook-url" title={bot.webhookUrl}>
          {bot.webhookUrl}
        </span>
      ) : (
        <span className="bot-hook-none">none</span>
      )}
      <button
        className="icon-btn"
        title={bot.webhookUrl ? "Edit webhook URL" : "Add a webhook URL"}
        onClick={() => {
          setDraft(bot.webhookUrl ?? "");
          setEditing(true);
        }}
      >
        <PencilIcon />
      </button>
      {bot.webhookUrl && bot.lastWebhookAt !== null && (
        <span
          className={`bot-hook-status ${
            bot.lastWebhookStatus === "ok" ? "ok" : "failed"
          }`}
          title={`Last delivery ${
            bot.lastWebhookStatus === "ok" ? "succeeded" : "failed"
          } at ${shortTime(bot.lastWebhookAt)}`}
        >
          <span className="bot-hook-dot" aria-hidden="true" />
          {bot.lastWebhookStatus === "ok" ? "delivered" : "failed"} ·{" "}
          {shortTime(bot.lastWebhookAt)}
        </span>
      )}
      {bot.webhookUrl && bot.lastWebhookAt === null && (
        <span className="bot-hook-status idle">no deliveries yet</span>
      )}
    </div>
  );
}

/* ================= Create bot — one screen ================= */

type CreatedBot = {
  botId: Id<"bots">;
  apiToken: string;
  name: string;
  emoji: string;
  installedChannel: { channelId: Id<"channels">; name: string } | null;
};

function CreateBotModal({
  workspaceId,
  channels,
  onClose,
}: {
  workspaceId: Id<"workspaces">;
  channels: Channel[];
  onClose: () => void;
}) {
  const createBot = useMutation(api.bots.create);
  const eligible = useMemo(() => installableChannels(channels), [channels]);
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState(DEFAULT_BOT_EMOJI);
  const [description, setDescription] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [installChannel, setInstallChannel] = useState<string>(
    eligible.find((c) => c.name === "general")?._id ?? eligible[0]?._id ?? ""
  );
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedBot | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy || created) return;
    setBusy(true);
    setError(null);
    try {
      const result = await createBot({
        name,
        avatarEmoji: emoji,
        description: description.trim() || undefined,
        webhookUrl: webhookUrl.trim() || undefined,
        channelId: installChannel
          ? (installChannel as Id<"channels">)
          : undefined,
      });
      setCreated({
        botId: result.botId,
        apiToken: result.apiToken,
        name: name.trim(),
        emoji,
        installedChannel: result.installedChannel,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create bot");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={created ? `${created.name} is live` : "Create a bot"} onClose={onClose} wide>
      <p className="modal-sub">
        {created
          ? "One more copy-paste and it's talking. The token below is shown only once."
          : "One screen, no review process. You get an API token and an MCP endpoint the moment you hit create."}
      </p>
      <div className="botmodal-grid">
        {/* ---- Left: form ---- */}
        <form className={`stack botmodal-form${created ? " done" : ""}`} onSubmit={submit}>
          <label className="field-label" htmlFor="bot-name">
            Name
          </label>
          <div className="bot-name-row">
            <div className="emoji-anchor">
              <button
                type="button"
                className="bot-emoji-btn"
                title="Pick an emoji face"
                disabled={!!created}
                onClick={() => setEmojiOpen((v) => !v)}
              >
                {emoji}
              </button>
              {emojiOpen && (
                <EmojiPicker
                  onClose={() => setEmojiOpen(false)}
                  onPick={(e) => {
                    setEmoji(e);
                    setEmojiOpen(false);
                  }}
                />
              )}
            </div>
            <input
              id="bot-name"
              className="input"
              placeholder="e.g. Deploy Bot"
              value={name}
              maxLength={40}
              autoFocus
              disabled={!!created}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <label className="field-label" htmlFor="bot-desc">
            Description <span className="muted">(optional)</span>
          </label>
          <input
            id="bot-desc"
            className="input"
            placeholder="What does it post?"
            value={description}
            maxLength={120}
            disabled={!!created}
            onChange={(e) => setDescription(e.target.value)}
          />
          <label className="field-label" htmlFor="bot-channel">
            Install to channel
          </label>
          <select
            id="bot-channel"
            className="input"
            value={installChannel}
            disabled={!!created}
            onChange={(e) => setInstallChannel(e.target.value)}
          >
            {eligible.map((c) => (
              <option key={c._id} value={c._id}>
                #{c.name}
              </option>
            ))}
          </select>
          <label className="field-label" htmlFor="bot-hook">
            Webhook URL <span className="muted">(optional)</span>
          </label>
          <input
            id="bot-hook"
            className="input"
            placeholder="https:// — we POST new messages here"
            value={webhookUrl}
            disabled={!!created}
            onChange={(e) => setWebhookUrl(e.target.value)}
          />
          {error && <div className="form-error">{error}</div>}
          {created ? (
            <div className="bot-created-note">
              <CheckIcon />
              <span>
                {created.installedChannel
                  ? `Created and installed — the snippet is ready to run as-is.`
                  : "Created — invite it to channels from the list, like a person."}
              </span>
            </div>
          ) : (
            <button
              className="btn"
              type="submit"
              disabled={!name.trim() || busy}
            >
              {busy ? "Creating…" : "Create bot"}
            </button>
          )}
        </form>

        {/* ---- Right: result ---- */}
        <div className="botmodal-result">
          {created ? (
            <BotResult created={created} channels={channels} workspaceId={workspaceId} onDone={onClose} />
          ) : (
            <div className="botmodal-preview">
              <div className="botmodal-preview-row">
                <span className="botmodal-step">1</span>
                <span>Create — get an API token instantly</span>
              </div>
              <div className="botmodal-preview-row">
                <span className="botmodal-step">2</span>
                <span>
                  Post with one <code>curl</code>, or plug into Claude with one{" "}
                  <code>claude mcp add</code>
                </span>
              </div>
              <div className="botmodal-preview-row">
                <span className="botmodal-step">3</span>
                <span>Add it to channels like a person — no approval flow</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function BotResult({
  created,
  channels,
  workspaceId,
  onDone,
}: {
  created: CreatedBot;
  channels: Channel[];
  workspaceId: Id<"workspaces">;
  onDone: () => void;
}) {
  const install = useMutation(api.bots.installToChannel);
  const navigate = useNavigate();
  const eligible = useMemo(() => installableChannels(channels), [channels]);
  const [testChannel, setTestChannel] = useState<string>(
    created.installedChannel?.channelId ??
      eligible.find((c) => c.name === "general")?._id ??
      eligible[0]?._id ??
      ""
  );
  const [testState, setTestState] = useState<
    "idle" | "sending" | "sent" | "failed"
  >("idle");

  const curlSnippet = `curl -X POST ${SITE_URL}/bot/message \\
  -H 'Authorization: Bearer ${created.apiToken}' \\
  -H 'Content-Type: application/json' \\
  -d '{"channelId":"${testChannel || "<channelId>"}","text":"Hello!"}'`;

  const mcpSnippet = `claude mcp add sparkbot --transport http ${SITE_URL}/mcp --header 'Authorization: Bearer ${created.apiToken}'`;

  async function sendTest() {
    if (!testChannel || testState === "sending") return;
    setTestState("sending");
    try {
      // Installing first makes the demo honest: bots can only post where
      // they've been invited, exactly like a person.
      await install({
        botId: created.botId,
        channelId: testChannel as Id<"channels">,
      });
      const res = await fetch(`${SITE_URL}/bot/message`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${created.apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          channelId: testChannel,
          text: `Hello from ${created.name}! ${created.emoji}`,
        }),
      });
      const json = (await res.json()) as { ok: boolean };
      setTestState(json.ok ? "sent" : "failed");
    } catch {
      setTestState("failed");
    }
  }

  const testChannelName =
    eligible.find((c) => c._id === testChannel)?.name ?? "";

  return (
    <div className="bot-result">
      {created.installedChannel && (
        <div className="bot-installed-chip" title="The bot can post here right now">
          <CheckIcon size={13} />
          <span>
            Installed to <strong>#{created.installedChannel.name}</strong> —
            the curl below works as-is
          </span>
        </div>
      )}
      <div className="bot-result-section">
        <div className="bot-result-label">
          API token{" "}
          <span className="bot-once">shown once — copy it now</span>
        </div>
        <div className="token-row">
          <input
            className="input token-input"
            readOnly
            value={created.apiToken}
            onFocus={(e) => e.currentTarget.select()}
          />
          <CopyButton text={created.apiToken} />
        </div>
      </div>

      <div className="bot-result-section">
        <div className="bot-result-label">Post a message with curl</div>
        <Snippet text={curlSnippet} />
      </div>

      <div className="bot-result-section">
        <div className="bot-result-label">Or hand it to Claude (MCP)</div>
        <Snippet text={mcpSnippet} />
      </div>

      <div className="bot-result-section bot-test">
        <div className="bot-result-label">Prove it works</div>
        <div className="bot-test-row">
          <select
            className="input bot-test-select"
            value={testChannel}
            onChange={(e) => {
              setTestChannel(e.target.value);
              setTestState("idle");
            }}
          >
            {eligible.map((c) => (
              <option key={c._id} value={c._id}>
                #{c.name}
              </option>
            ))}
          </select>
          <button
            className="btn"
            disabled={!testChannel || testState === "sending"}
            onClick={() => void sendTest()}
          >
            {testState === "sending" ? "Sending…" : "Send a test message"}
          </button>
        </div>
        {testState === "sent" && (
          <div className="bot-test-ok">
            <CheckIcon />
            <span>
              Posted to #{testChannelName} —{" "}
              <button
                className="bot-test-link"
                onClick={() => {
                  onDone();
                  navigate(`/w/${workspaceId}/c/${testChannel}`);
                }}
              >
                see it live
              </button>
            </span>
          </div>
        )}
        {testState === "failed" && (
          <div className="form-error">
            That didn&rsquo;t go through — check the channel and try again.
          </div>
        )}
      </div>

      <button className="btn btn-ghost bot-done" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

/* ================= Small helpers ================= */

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="btn btn-copy"
      onClick={() => {
        navigator.clipboard
          .writeText(text)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          })
          .catch(() => {});
      }}
    >
      <CopyIcon />
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

function Snippet({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="code-block">
      <pre>{text}</pre>
      <button
        className="code-copy"
        title="Copy"
        onClick={() => {
          navigator.clipboard
            .writeText(text)
            .then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            })
            .catch(() => {});
        }}
      >
        {copied ? <CheckIcon size={13} /> : <CopyIcon />}
      </button>
    </div>
  );
}
