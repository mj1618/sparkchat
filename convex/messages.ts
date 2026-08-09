import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  requireChannelAccess,
  getChannelAccess,
  getChannelMembership,
  getViewer,
  getWorkspaceMembership,
} from "./helpers";
import { scheduleBotWebhooks } from "./bots";

/** Join author, grouped reactions, replyCount, and file URL onto messages. */
async function enrich(
  ctx: QueryCtx,
  messages: Doc<"messages">[],
  myUserId: Id<"users">
) {
  const userCache = new Map<Id<"users">, Doc<"users"> | null>();
  const getUser = async (id: Id<"users">) => {
    if (!userCache.has(id)) userCache.set(id, await ctx.db.get(id));
    return userCache.get(id) ?? null;
  };
  // Bot authors render with their emoji avatar; cache the bots lookup.
  const botEmojiCache = new Map<Id<"users">, string | null>();
  const getBotEmoji = async (id: Id<"users">) => {
    if (!botEmojiCache.has(id)) {
      const bot = await ctx.db
        .query("bots")
        .withIndex("by_user", (q) => q.eq("userId", id))
        .unique();
      botEmojiCache.set(id, bot?.avatarEmoji ?? null);
    }
    return botEmojiCache.get(id) ?? null;
  };

  const out = [];
  for (const m of messages) {
    const author = await getUser(m.authorId);
    const deleted = m.deletedAt !== undefined;

    // Reactions grouped by emoji, in order of first appearance.
    const groups: {
      emoji: string;
      count: number;
      mine: boolean;
      users: string[];
    }[] = [];
    if (!deleted) {
      const rows = await ctx.db
        .query("reactions")
        .withIndex("by_message", (q) => q.eq("messageId", m._id))
        .collect();
      const byEmoji = new Map<string, (typeof groups)[number]>();
      for (const r of rows) {
        let g = byEmoji.get(r.emoji);
        if (!g) {
          g = { emoji: r.emoji, count: 0, mine: false, users: [] };
          byEmoji.set(r.emoji, g);
          groups.push(g);
        }
        g.count++;
        if (r.userId === myUserId) g.mine = true;
        const u = await getUser(r.userId);
        if (u) g.users.push(u.name);
      }
    }

    out.push({
      _id: m._id,
      _creationTime: m._creationTime,
      channelId: m.channelId,
      authorId: m.authorId,
      author: {
        name: author?.name ?? "Unknown",
        imageUrl: author?.imageUrl,
        isBot: author?.isBot ?? false,
        avatarEmoji: author?.isBot ? await getBotEmoji(m.authorId) : null,
      },
      text: deleted ? "" : m.text,
      deleted,
      reactions: groups,
      editedAt: m.editedAt,
      parentId: m.parentId,
      replyCount: m.replyCount ?? 0,
      system: m.system ?? false,
      mine: m.authorId === myUserId,
      fileId: deleted ? undefined : m.fileId,
      fileName: deleted ? undefined : m.fileName,
      fileType: deleted ? undefined : m.fileType,
      fileSize: deleted ? undefined : m.fileSize,
      fileUrl:
        !deleted && m.fileId ? await ctx.storage.getUrl(m.fileId) : null,
    });
  }
  return out;
}

/**
 * Paginated top-level messages, newest first (reverse in the UI for newest
 * last). Compatible with usePaginatedQuery. Thread replies excluded.
 */
export const list = query({
  args: {
    channelId: v.id("channels"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { channelId, paginationOpts }) => {
    // Empty page (not a throw) when the viewer can't read this channel any
    // more — a removed guest's live subscription re-runs before unmount.
    const access = await getChannelAccess(ctx, channelId);
    if (!access)
      return { page: [], isDone: true, continueCursor: "" };
    const { user } = access;
    const result = await ctx.db
      .query("messages")
      .withIndex("by_channel", (q) => q.eq("channelId", channelId))
      .order("desc")
      .filter((q) => q.eq(q.field("parentId"), undefined))
      .paginate(paginationOpts);
    return {
      ...result,
      page: await enrich(ctx, result.page, user._id),
    };
  },
});

/** All replies in a thread (oldest first) plus the enriched parent. */
export const listThread = query({
  args: { parentId: v.id("messages") },
  handler: async (ctx, { parentId }) => {
    // Null (not a throw) when the thread's channel became unreadable.
    const parent = await ctx.db.get(parentId);
    if (!parent) return null;
    const access = await getChannelAccess(ctx, parent.channelId);
    if (!access) return null;
    const { user } = access;
    const replies = await ctx.db
      .query("messages")
      .withIndex("by_parent", (q) => q.eq("parentId", parentId))
      .collect();
    const [enrichedParent] = await enrich(ctx, [parent], user._id);
    return {
      parent: enrichedParent,
      replies: await enrich(ctx, replies, user._id),
    };
  },
});

/**
 * Full-text search across all channels visible to me in a workspace.
 * Returns up to 20 matches (best first) with channel context for the
 * quick switcher.
 */
export const search = query({
  args: { workspaceId: v.id("workspaces"), query: v.string() },
  handler: async (ctx, { workspaceId, query: text }) => {
    // Empty (not a throw) when workspace access is gone mid-search.
    const user = await getViewer(ctx);
    if (!user) return [];
    const membership = await getWorkspaceMembership(ctx, workspaceId, user._id);
    if (!membership) return [];
    const q = text.trim();
    if (q.length < 2) return [];

    // Channels in this workspace I'm allowed to read.
    const channels = await ctx.db
      .query("channels")
      .withIndex("by_workspace", (idx) => idx.eq("workspaceId", workspaceId))
      .collect();
    const visible = new Map<Id<"channels">, Doc<"channels">>();
    for (const channel of channels) {
      const cm = await getChannelMembership(ctx, channel._id, user._id);
      const ok =
        channel.kind === "channel" || channel.kind === "external"
          ? membership.role !== "guest" || cm !== null
          : cm !== null;
      if (ok) visible.set(channel._id, channel);
    }

    const hits = await ctx.db
      .query("messages")
      .withSearchIndex("search_text", (idx) => idx.search("text", q))
      .take(80);

    const userCache = new Map<Id<"users">, Doc<"users"> | null>();
    const out = [];
    for (const m of hits) {
      const channel = visible.get(m.channelId);
      if (!channel) continue;
      if (m.deletedAt !== undefined || m.system) continue;
      if (!userCache.has(m.authorId))
        userCache.set(m.authorId, await ctx.db.get(m.authorId));
      const author = userCache.get(m.authorId) ?? null;
      let channelLabel = channel.name ? `#${channel.name}` : "";
      if (channel.kind === "dm") {
        const rows = await ctx.db
          .query("channelMembers")
          .withIndex("by_channel", (idx) => idx.eq("channelId", channel._id))
          .collect();
        const otherRow = rows.find((r) => r.userId !== user._id) ?? rows[0];
        const other = otherRow ? await ctx.db.get(otherRow.userId) : null;
        channelLabel = other?.name ?? "Direct message";
      }
      out.push({
        _id: m._id,
        _creationTime: m._creationTime,
        channelId: m.channelId,
        channelLabel,
        channelKind: channel.kind,
        text: m.text.length > 160 ? m.text.slice(0, 157) + "…" : m.text,
        authorName: author?.name ?? "Unknown",
        parentId: m.parentId,
      });
      if (out.length >= 20) break;
    }
    return out;
  },
});

/**
 * Send a message. Thread replies via parentId (bumps parent replyCount).
 * Also clears my typing indicator and marks the channel read for me.
 */
export const send = mutation({
  args: {
    channelId: v.id("channels"),
    text: v.string(),
    parentId: v.optional(v.id("messages")),
    fileId: v.optional(v.id("_storage")),
    fileName: v.optional(v.string()),
    fileType: v.optional(v.string()),
    fileSize: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { channelId, text, parentId, fileId, fileName, fileType, fileSize }
  ) => {
    const { user, channelMembership } = await requireChannelAccess(
      ctx,
      channelId
    );
    const trimmed = text.trim();
    if (!trimmed && !fileId) throw new Error("Message is empty");

    // Threads are one level deep: replying to a reply attaches to the root.
    let rootId = parentId;
    if (parentId) {
      const parent = await ctx.db.get(parentId);
      if (!parent || parent.channelId !== channelId)
        throw new Error("Thread parent not found in this channel");
      if (parent.parentId) rootId = parent.parentId;
    }

    const messageId = await ctx.db.insert("messages", {
      channelId,
      authorId: user._id,
      text: trimmed,
      parentId: rootId,
      fileId,
      fileName,
      fileType,
      fileSize,
    });

    if (rootId) {
      const root = await ctx.db.get(rootId);
      if (root)
        await ctx.db.patch(rootId, { replyCount: (root.replyCount ?? 0) + 1 });
    }

    // Clear my typing indicator.
    const typingRow = await ctx.db
      .query("typing")
      .withIndex("by_channel_user", (q) =>
        q.eq("channelId", channelId).eq("userId", user._id)
      )
      .unique();
    if (typingRow) await ctx.db.delete(typingRow._id);

    // Notify installed bots that have outbound webhooks.
    await scheduleBotWebhooks(ctx, {
      channelId,
      messageId,
      text: trimmed,
      authorId: user._id,
      authorName: user.name,
    });

    // Sending marks the channel read for me.
    const now = Date.now();
    if (channelMembership) {
      await ctx.db.patch(channelMembership._id, { lastReadTime: now });
    } else {
      await ctx.db.insert("channelMembers", {
        channelId,
        userId: user._id,
        lastReadTime: now,
      });
    }

    return messageId;
  },
});

/** Edit my own message. */
export const edit = mutation({
  args: { messageId: v.id("messages"), text: v.string() },
  handler: async (ctx, { messageId, text }) => {
    const message = await ctx.db.get(messageId);
    if (!message) throw new Error("Message not found");
    const { user } = await requireChannelAccess(ctx, message.channelId);
    if (message.authorId !== user._id)
      throw new Error("You can only edit your own messages");
    if (message.deletedAt !== undefined)
      throw new Error("Message was deleted");
    const trimmed = text.trim();
    if (!trimmed) throw new Error("Message is empty");
    await ctx.db.patch(messageId, { text: trimmed, editedAt: Date.now() });
  },
});

/** Soft-delete my own message (owners/admins can delete anyone's). */
export const remove = mutation({
  args: { messageId: v.id("messages") },
  handler: async (ctx, { messageId }) => {
    const message = await ctx.db.get(messageId);
    if (!message) throw new Error("Message not found");
    const { user, membership } = await requireChannelAccess(
      ctx,
      message.channelId
    );
    const canModerate =
      membership.role === "owner" || membership.role === "admin";
    if (message.authorId !== user._id && !canModerate)
      throw new Error("You can only delete your own messages");
    if (message.deletedAt !== undefined) return;
    await ctx.db.patch(messageId, { deletedAt: Date.now() });
    if (message.parentId) {
      const parent = await ctx.db.get(message.parentId);
      if (parent && (parent.replyCount ?? 0) > 0)
        await ctx.db.patch(message.parentId, {
          replyCount: (parent.replyCount ?? 0) - 1,
        });
    }
  },
});
