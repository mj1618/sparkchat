import {
  query,
  mutation,
  internalQuery,
  internalMutation,
  internalAction,
} from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  requireUser,
  requireChannelAccess,
  requireWorkspaceMember,
  getWorkspaceMembership,
  getChannelMembership,
} from "./helpers";

/** Crypto-random API token, shown in full only at create/regenerate time. */
function newApiToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return (
    "spark_" +
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  );
}

/** Bot shape safe to return after creation (token masked). */
function publicBot(bot: Doc<"bots">) {
  return {
    _id: bot._id,
    _creationTime: bot._creationTime,
    userId: bot.userId,
    name: bot.name,
    description: bot.description,
    avatarEmoji: bot.avatarEmoji,
    webhookUrl: bot.webhookUrl,
    lastWebhookStatus: bot.lastWebhookStatus ?? null,
    lastWebhookAt: bot.lastWebhookAt ?? null,
    tokenPreview: "spark_…" + bot.apiToken.slice(-4),
    createdBy: bot.createdBy,
  };
}

/**
 * Add a bot's user to a channel (and its workspace, role "bot") plus a system
 * message — the shared guts of installToChannel and create-with-channel.
 * Returns false when the bot was already installed there.
 */
async function installBot(
  ctx: MutationCtx,
  bot: Doc<"bots">,
  channel: Doc<"channels">,
  installer: Doc<"users">
): Promise<boolean> {
  const wsMembership = await getWorkspaceMembership(
    ctx,
    channel.workspaceId,
    bot.userId
  );
  if (!wsMembership) {
    await ctx.db.insert("members", {
      workspaceId: channel.workspaceId,
      userId: bot.userId,
      role: "bot",
    });
  }
  const cm = await getChannelMembership(ctx, channel._id, bot.userId);
  if (cm) return false; // already there
  await ctx.db.insert("channelMembers", {
    channelId: channel._id,
    userId: bot.userId,
    lastReadTime: Date.now(),
  });
  await ctx.db.insert("messages", {
    channelId: channel._id,
    authorId: bot.userId,
    text: `${bot.avatarEmoji ?? "🤖"} ${bot.name} was added by ${installer.name}`,
    system: true,
  });
  return true;
}

async function requireOwnedBot(
  ctx: QueryCtx | MutationCtx,
  botId: Id<"bots">
): Promise<{ user: Doc<"users">; bot: Doc<"bots"> }> {
  const user = await requireUser(ctx);
  const bot = await ctx.db.get(botId);
  if (!bot) throw new Error("Bot not found");
  if (bot.createdBy !== user._id)
    throw new Error("Only the bot's creator can do that");
  return { user, bot };
}

/**
 * Create a bot: a user row (isBot) plus a bots row holding the API token.
 * The full token is returned ONCE here — afterwards only a preview is shown.
 * When channelId is given, the bot is installed there immediately so the
 * curl snippet shown after creation works verbatim.
 */
export const create = mutation({
  args: {
    name: v.string(),
    description: v.optional(v.string()),
    avatarEmoji: v.optional(v.string()),
    webhookUrl: v.optional(v.string()),
    channelId: v.optional(v.id("channels")),
  },
  handler: async (
    ctx,
    { name, description, avatarEmoji, webhookUrl, channelId }
  ) => {
    const user = await requireUser(ctx);
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Bot name is required");
    if (webhookUrl && !/^https?:\/\//.test(webhookUrl))
      throw new Error("Webhook URL must start with http:// or https://");

    // Validate the install target BEFORE creating anything.
    let target: Doc<"channels"> | null = null;
    if (channelId) {
      const { channel, membership } = await requireChannelAccess(
        ctx,
        channelId
      );
      if (membership.role === "guest")
        throw new Error("Guests cannot install bots");
      if (channel.kind === "dm")
        throw new Error("Bots cannot join DMs");
      target = channel;
    }

    const botUserId = await ctx.db.insert("users", {
      tokenIdentifier: `bot|${crypto.randomUUID()}`,
      name: trimmed,
      isBot: true,
    });
    const apiToken = newApiToken();
    const botId = await ctx.db.insert("bots", {
      userId: botUserId,
      name: trimmed,
      description,
      avatarEmoji,
      webhookUrl,
      apiToken,
      createdBy: user._id,
    });

    let installedChannel: { channelId: Id<"channels">; name: string } | null =
      null;
    if (target) {
      const bot = await ctx.db.get(botId);
      if (bot) {
        await installBot(ctx, bot, target, user);
        installedChannel = { channelId: target._id, name: target.name };
      }
    }
    return { botId, apiToken, installedChannel };
  },
});

/** Bots I created (tokens masked). */
export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const bots = await ctx.db
      .query("bots")
      .withIndex("by_creator", (q) => q.eq("createdBy", user._id))
      .collect();
    return bots.map(publicBot);
  },
});

/**
 * Bots relevant to a workspace, for the Bots screen: every bot I created,
 * plus any bot installed in a channel of this workspace, each with the list
 * of workspace channels it is installed in. Guests see nothing.
 */
export const listForWorkspace = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, { workspaceId }) => {
    const { user, membership } = await requireWorkspaceMember(
      ctx,
      workspaceId
    );
    if (membership.role === "guest") return [];

    const channels = await ctx.db
      .query("channels")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .collect();

    const botDocs = new Map<Id<"bots">, Doc<"bots">>();
    const botChannels = new Map<
      Id<"bots">,
      { channelId: Id<"channels">; name: string; kind: string }[]
    >();
    const botByUser = new Map<Id<"users">, Doc<"bots"> | null>();

    for (const channel of channels) {
      if (channel.kind === "dm") continue;
      const rows = await ctx.db
        .query("channelMembers")
        .withIndex("by_channel", (q) => q.eq("channelId", channel._id))
        .collect();
      for (const row of rows) {
        if (!botByUser.has(row.userId)) {
          const u = await ctx.db.get(row.userId);
          botByUser.set(
            row.userId,
            u?.isBot
              ? await ctx.db
                  .query("bots")
                  .withIndex("by_user", (q) => q.eq("userId", row.userId))
                  .unique()
              : null
          );
        }
        const bot = botByUser.get(row.userId);
        if (!bot) continue;
        botDocs.set(bot._id, bot);
        const list = botChannels.get(bot._id) ?? [];
        list.push({
          channelId: channel._id,
          name: channel.name,
          kind: channel.kind,
        });
        botChannels.set(bot._id, list);
      }
    }

    // My bots appear even before they're installed anywhere here.
    const mine = await ctx.db
      .query("bots")
      .withIndex("by_creator", (q) => q.eq("createdBy", user._id))
      .collect();
    for (const bot of mine) botDocs.set(bot._id, bot);

    return [...botDocs.values()]
      .map((bot) => ({
        ...publicBot(bot),
        mine: bot.createdBy === user._id,
        channels: (botChannels.get(bot._id) ?? []).sort((a, b) =>
          a.name.localeCompare(b.name)
        ),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

/** One of my bots (token masked). */
export const get = query({
  args: { botId: v.id("bots") },
  handler: async (ctx, { botId }) => {
    const { bot } = await requireOwnedBot(ctx, botId);
    return publicBot(bot);
  },
});

/** Set or clear (pass no webhookUrl) the outbound webhook. Creator only. */
export const setWebhook = mutation({
  args: { botId: v.id("bots"), webhookUrl: v.optional(v.string()) },
  handler: async (ctx, { botId, webhookUrl }) => {
    const { bot } = await requireOwnedBot(ctx, botId);
    if (webhookUrl && !/^https?:\/\//.test(webhookUrl))
      throw new Error("Webhook URL must start with http:// or https://");
    await ctx.db.patch(bot._id, { webhookUrl: webhookUrl ?? undefined });
  },
});

/** Rotate the API token; the old one stops working immediately. */
export const regenerateToken = mutation({
  args: { botId: v.id("bots") },
  handler: async (ctx, { botId }) => {
    const { bot } = await requireOwnedBot(ctx, botId);
    const apiToken = newApiToken();
    await ctx.db.patch(bot._id, { apiToken });
    return { apiToken };
  },
});

/**
 * Install a bot into a channel — like inviting a person. Adds the bot's user
 * to the workspace (role "bot") and to the channel's channelMembers.
 * Any non-guest member with access to the channel can install.
 */
export const installToChannel = mutation({
  args: { botId: v.id("bots"), channelId: v.id("channels") },
  handler: async (ctx, { botId, channelId }) => {
    const { user, channel, membership } = await requireChannelAccess(
      ctx,
      channelId
    );
    if (membership.role === "guest")
      throw new Error("Guests cannot install bots");
    if (channel.kind === "dm") throw new Error("Bots cannot join DMs");
    const bot = await ctx.db.get(botId);
    if (!bot) throw new Error("Bot not found");
    const installed = await installBot(ctx, bot, channel, user);
    return { installed };
  },
});

/**
 * Delete a bot: removes every channel/workspace membership and the bots row
 * (which kills the API token instantly). The bot's user row stays so its old
 * messages keep their author. Creator only.
 */
export const remove = mutation({
  args: { botId: v.id("bots") },
  handler: async (ctx, { botId }) => {
    const { bot } = await requireOwnedBot(ctx, botId);
    const cms = await ctx.db
      .query("channelMembers")
      .withIndex("by_user", (q) => q.eq("userId", bot.userId))
      .collect();
    for (const cm of cms) await ctx.db.delete(cm._id);
    const ms = await ctx.db
      .query("members")
      .withIndex("by_user", (q) => q.eq("userId", bot.userId))
      .collect();
    for (const m of ms) await ctx.db.delete(m._id);
    await ctx.db.delete(bot._id);
  },
});

/** Bots installed in a channel. */
export const listForChannel = query({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const { user } = await requireChannelAccess(ctx, channelId);
    const rows = await ctx.db
      .query("channelMembers")
      .withIndex("by_channel", (q) => q.eq("channelId", channelId))
      .collect();
    const out = [];
    for (const row of rows) {
      const u = await ctx.db.get(row.userId);
      if (!u?.isBot) continue;
      const bot = await ctx.db
        .query("bots")
        .withIndex("by_user", (q) => q.eq("userId", row.userId))
        .unique();
      if (!bot) continue;
      out.push({
        botId: bot._id,
        userId: bot.userId,
        name: bot.name,
        description: bot.description,
        avatarEmoji: bot.avatarEmoji,
        hasWebhook: !!bot.webhookUrl,
        mine: bot.createdBy === user._id,
      });
    }
    return out;
  },
});

/** Remove a bot from a channel (and from the workspace if that was its last channel there). */
export const uninstall = mutation({
  args: { botId: v.id("bots"), channelId: v.id("channels") },
  handler: async (ctx, { botId, channelId }) => {
    const { channel, membership } = await requireChannelAccess(ctx, channelId);
    if (membership.role === "guest")
      throw new Error("Guests cannot remove bots");
    const bot = await ctx.db.get(botId);
    if (!bot) throw new Error("Bot not found");
    const cm = await getChannelMembership(ctx, channelId, bot.userId);
    if (cm) await ctx.db.delete(cm._id);

    // If the bot is in no other channel of this workspace, drop its membership.
    const remaining = await ctx.db
      .query("channelMembers")
      .withIndex("by_user", (q) => q.eq("userId", bot.userId))
      .collect();
    let stillInWorkspace = false;
    for (const r of remaining) {
      const c = await ctx.db.get(r.channelId);
      if (c && c.workspaceId === channel.workspaceId) {
        stillInWorkspace = true;
        break;
      }
    }
    if (!stillInWorkspace) {
      const wsMembership = await getWorkspaceMembership(
        ctx,
        channel.workspaceId,
        bot.userId
      );
      if (wsMembership) await ctx.db.delete(wsMembership._id);
    }
  },
});

// ---------------------------------------------------------------------------
// Outbound webhooks
// ---------------------------------------------------------------------------

/**
 * After a message lands in a channel, POST it to every installed bot that has
 * a webhookUrl (except the author itself, so bots don't loop on their own
 * messages). Fire-and-forget: scheduled action, failures ignored.
 */
export async function scheduleBotWebhooks(
  ctx: MutationCtx,
  args: {
    channelId: Id<"channels">;
    messageId: Id<"messages">;
    text: string;
    authorId: Id<"users">;
    authorName: string;
  }
) {
  const rows = await ctx.db
    .query("channelMembers")
    .withIndex("by_channel", (q) => q.eq("channelId", args.channelId))
    .collect();
  const targets: { botId: Id<"bots">; url: string }[] = [];
  for (const row of rows) {
    if (row.userId === args.authorId) continue;
    const u = await ctx.db.get(row.userId);
    if (!u?.isBot) continue;
    const bot = await ctx.db
      .query("bots")
      .withIndex("by_user", (q) => q.eq("userId", row.userId))
      .unique();
    if (bot?.webhookUrl) targets.push({ botId: bot._id, url: bot.webhookUrl });
  }
  if (targets.length === 0) return;
  const channel = await ctx.db.get(args.channelId);
  const workspace = channel ? await ctx.db.get(channel.workspaceId) : null;
  const payload = JSON.stringify({
    channelId: args.channelId,
    channelName: channel?.name ?? "",
    workspaceName: workspace?.name ?? "",
    author: args.authorName,
    text: args.text,
    messageId: args.messageId,
    ts: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.bots.deliverWebhooks, {
    targets,
    payload,
  });
}

/**
 * POST the payload to each webhook with a 5s timeout. Best-effort — failures
 * never block chat — but each attempt's outcome is written back onto the bot
 * row (lastWebhookStatus/lastWebhookAt) so creators can see delivery health.
 */
export const deliverWebhooks = internalAction({
  args: {
    targets: v.array(v.object({ botId: v.id("bots"), url: v.string() })),
    payload: v.string(),
  },
  handler: async (ctx, { targets, payload }) => {
    await Promise.all(
      targets.map(async ({ botId, url }) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        let ok = false;
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: payload,
            signal: controller.signal,
          });
          ok = res.ok;
        } catch {
          ok = false;
        } finally {
          clearTimeout(timer);
        }
        await ctx.runMutation(internal.bots.recordWebhookResult, {
          botId,
          ok,
        });
      })
    );
  },
});

/** Store the outcome of the latest webhook delivery on the bot row. */
export const recordWebhookResult = internalMutation({
  args: { botId: v.id("bots"), ok: v.boolean() },
  handler: async (ctx, { botId, ok }) => {
    const bot = await ctx.db.get(botId);
    if (!bot) return; // deleted since the delivery was scheduled
    await ctx.db.patch(botId, {
      lastWebhookStatus: ok ? "ok" : "failed",
      lastWebhookAt: Date.now(),
    });
  },
});

// ---------------------------------------------------------------------------
// Internal functions backing the HTTP + MCP endpoints (Bearer apiToken auth)
// ---------------------------------------------------------------------------

type ApiError = { ok: false; status: number; error: string };
const err = (status: number, error: string): ApiError => ({
  ok: false,
  status,
  error,
});

async function botByToken(
  ctx: QueryCtx | MutationCtx,
  apiToken: string
): Promise<Doc<"bots"> | null> {
  if (!apiToken) return null;
  return await ctx.db
    .query("bots")
    .withIndex("by_apiToken", (q) => q.eq("apiToken", apiToken))
    .unique();
}

/** POST /bot/message + MCP send_message: post as the bot into a channel. */
export const apiSend = internalMutation({
  args: {
    apiToken: v.string(),
    channelId: v.string(),
    text: v.string(),
  },
  handler: async (ctx, { apiToken, channelId, text }) => {
    const bot = await botByToken(ctx, apiToken);
    if (!bot) return err(401, "Invalid API token");
    const id = ctx.db.normalizeId("channels", channelId);
    if (!id) return err(400, "Invalid channelId");
    const channel = await ctx.db.get(id);
    if (!channel) return err(404, "Channel not found");
    const cm = await getChannelMembership(ctx, id, bot.userId);
    if (!cm) return err(403, "Bot is not installed in this channel");
    const trimmed = text.trim();
    if (!trimmed) return err(400, "Message text is empty");
    const messageId = await ctx.db.insert("messages", {
      channelId: id,
      authorId: bot.userId,
      text: trimmed,
    });
    await ctx.db.patch(cm._id, { lastReadTime: Date.now() });
    await scheduleBotWebhooks(ctx, {
      channelId: id,
      messageId,
      text: trimmed,
      authorId: bot.userId,
      authorName: bot.name,
    });
    return { ok: true as const, messageId };
  },
});

/** GET /bot/channels + MCP list_channels: channels the bot is installed in. */
export const apiChannels = internalQuery({
  args: { apiToken: v.string() },
  handler: async (ctx, { apiToken }) => {
    const bot = await botByToken(ctx, apiToken);
    if (!bot) return err(401, "Invalid API token");
    const rows = await ctx.db
      .query("channelMembers")
      .withIndex("by_user", (q) => q.eq("userId", bot.userId))
      .collect();
    const channels = [];
    for (const row of rows) {
      const channel = await ctx.db.get(row.channelId);
      if (!channel) continue;
      const workspace = await ctx.db.get(channel.workspaceId);
      channels.push({
        channelId: channel._id,
        name: channel.name,
        kind: channel.kind,
        workspaceId: channel.workspaceId,
        workspaceName: workspace?.name ?? "",
      });
    }
    return { ok: true as const, bot: bot.name, channels };
  },
});

/** GET /bot/messages + MCP read_messages: recent messages (oldest first). */
export const apiMessages = internalQuery({
  args: {
    apiToken: v.string(),
    channelId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { apiToken, channelId, limit }) => {
    const bot = await botByToken(ctx, apiToken);
    if (!bot) return err(401, "Invalid API token");
    const id = ctx.db.normalizeId("channels", channelId);
    if (!id) return err(400, "Invalid channelId");
    const cm = await getChannelMembership(ctx, id, bot.userId);
    if (!cm) return err(403, "Bot is not installed in this channel");
    const n = Math.max(1, Math.min(Math.floor(limit ?? 25), 100));
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_channel", (q) => q.eq("channelId", id))
      .order("desc")
      .filter((q) => q.eq(q.field("deletedAt"), undefined))
      .take(n);
    const userCache = new Map<Id<"users">, Doc<"users"> | null>();
    const messages = [];
    for (const m of rows.reverse()) {
      if (!userCache.has(m.authorId))
        userCache.set(m.authorId, await ctx.db.get(m.authorId));
      const author = userCache.get(m.authorId) ?? null;
      messages.push({
        id: m._id,
        text: m.text,
        author: author?.name ?? "Unknown",
        authorIsBot: author?.isBot ?? false,
        system: m.system ?? false,
        ts: m._creationTime,
      });
    }
    return { ok: true as const, messages };
  },
});

// ---------------------------------------------------------------------------
// CLI test helpers (internal — not callable from clients)
// ---------------------------------------------------------------------------

/**
 * Seed an isolated workspace + channel + two bots for end-to-end HTTP tests:
 *   npx convex run bots:testSetup '{"echoWebhookUrl":"https://<site>/bot/echo?token=..."}'
 * Bot A ("Pinger") posts; bot B ("Echo Bot") has the webhook. Clean up with
 * bots:testCleanup.
 */
export const testSetup = internalMutation({
  args: { echoWebhookUrl: v.optional(v.string()) },
  handler: async (ctx, { echoWebhookUrl }) => {
    const ownerId = await ctx.db.insert("users", {
      tokenIdentifier: `test|bot-owner-${crypto.randomUUID()}`,
      name: "Bot Tester",
    });
    const workspaceId = await ctx.db.insert("workspaces", {
      name: "Bot Test WS",
      createdBy: ownerId,
    });
    await ctx.db.insert("members", {
      workspaceId,
      userId: ownerId,
      role: "owner",
    });
    const channelId = await ctx.db.insert("channels", {
      workspaceId,
      name: "bot-lab",
      kind: "channel",
      createdBy: ownerId,
    });
    await ctx.db.insert("channelMembers", {
      channelId,
      userId: ownerId,
      lastReadTime: Date.now(),
    });

    const makeBot = async (name: string, webhookUrl?: string) => {
      const userId = await ctx.db.insert("users", {
        tokenIdentifier: `bot|${crypto.randomUUID()}`,
        name,
        isBot: true,
      });
      const apiToken = newApiToken();
      const botId = await ctx.db.insert("bots", {
        userId,
        name,
        apiToken,
        webhookUrl,
        createdBy: ownerId,
      });
      await ctx.db.insert("members", { workspaceId, userId, role: "bot" });
      await ctx.db.insert("channelMembers", {
        channelId,
        userId,
        lastReadTime: Date.now(),
      });
      return { botId, apiToken };
    };
    const pinger = await makeBot("Pinger");
    const echo = await makeBot("Echo Bot", echoWebhookUrl);
    return { workspaceId, channelId, pinger, echo };
  },
});

/** Set a bot's webhookUrl from the CLI (tokens aren't known before setup). */
export const testSetBotWebhook = internalMutation({
  args: { botId: v.id("bots"), webhookUrl: v.optional(v.string()) },
  handler: async (ctx, { botId, webhookUrl }) => {
    await ctx.db.patch(botId, { webhookUrl: webhookUrl ?? undefined });
  },
});

/** List a channel's messages from the CLI (for verifying HTTP posts). */
export const testListMessages = internalQuery({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_channel", (q) => q.eq("channelId", channelId))
      .collect();
    const out = [];
    for (const m of rows) {
      const author = await ctx.db.get(m.authorId);
      out.push({ id: m._id, author: author?.name, text: m.text });
    }
    return out;
  },
});

/**
 * Backing store for POST /webhook-sink (see http.ts): records the latest
 * received payload into the progress table under piece "webhook-test" so an
 * end-to-end outbound-webhook test can verify receipt, then clean up.
 */
export const sinkRecord = internalMutation({
  args: { payload: v.string() },
  handler: async (ctx, { payload }) => {
    const existing = await ctx.db
      .query("progress")
      .withIndex("by_piece", (q) => q.eq("piece", "webhook-test"))
      .first();
    const doc = {
      piece: "webhook-test",
      status: "building",
      round: 0,
      note: payload.slice(0, 400),
      updatedAt: Date.now(),
    };
    if (existing) await ctx.db.patch(existing._id, doc);
    else await ctx.db.insert("progress", doc);
  },
});

/** Remove the webhook-test sink row after a test run. */
export const sinkClear = internalMutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db
      .query("progress")
      .withIndex("by_piece", (q) => q.eq("piece", "webhook-test"))
      .first();
    if (existing) await ctx.db.delete(existing._id);
  },
});

/** Delete everything testSetup created. */
export const testCleanup = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, { workspaceId }) => {
    const channels = await ctx.db
      .query("channels")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .collect();
    for (const channel of channels) {
      for (const m of await ctx.db
        .query("messages")
        .withIndex("by_channel", (q) => q.eq("channelId", channel._id))
        .collect())
        await ctx.db.delete(m._id);
      for (const cm of await ctx.db
        .query("channelMembers")
        .withIndex("by_channel", (q) => q.eq("channelId", channel._id))
        .collect())
        await ctx.db.delete(cm._id);
      await ctx.db.delete(channel._id);
    }
    const members = await ctx.db
      .query("members")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .collect();
    for (const member of members) {
      const u = await ctx.db.get(member.userId);
      if (u?.isBot) {
        const bot = await ctx.db
          .query("bots")
          .withIndex("by_user", (q) => q.eq("userId", u._id))
          .unique();
        if (bot) await ctx.db.delete(bot._id);
        await ctx.db.delete(u._id);
      } else if (u?.tokenIdentifier.startsWith("test|")) {
        await ctx.db.delete(u._id);
      }
      await ctx.db.delete(member._id);
    }
    await ctx.db.delete(workspaceId);
  },
});
