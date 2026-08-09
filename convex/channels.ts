import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  requireWorkspaceMember,
  requireChannelAccess,
  getChannelMembership,
  isOnline,
  channelPeerIds,
} from "./helpers";

const UNREAD_CAP = 99;

/** For DM channels: the other participant (or null). */
async function dmOtherUser(
  ctx: QueryCtx,
  channel: Doc<"channels">,
  myUserId: Id<"users">
) {
  if (channel.kind !== "dm") return null;
  const members = await ctx.db
    .query("channelMembers")
    .withIndex("by_channel", (q) => q.eq("channelId", channel._id))
    .collect();
  const otherRow = members.find((m) => m.userId !== myUserId);
  // Self-DM ("notes to self") has only me.
  const other = otherRow ? await ctx.db.get(otherRow.userId) : await ctx.db.get(myUserId);
  if (!other) return null;
  const now = Date.now();
  return {
    userId: other._id,
    name: other.name,
    imageUrl: other.imageUrl,
    isBot: other.isBot ?? false,
    online: isOnline(other, now),
  };
}

/**
 * Channels visible to me in a workspace, each with unreadCount (capped at 99,
 * excluding my own messages, deleted messages, and thread replies) and
 * lastMessageTime. Guests only see channels they are channelMembers of.
 */
export const listForWorkspace = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, { workspaceId }) => {
    const { user, membership } = await requireWorkspaceMember(ctx, workspaceId);
    const channels = await ctx.db
      .query("channels")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .collect();
    const out = [];
    for (const channel of channels) {
      const cm = await getChannelMembership(ctx, channel._id, user._id);
      const visible =
        channel.kind === "channel"
          ? membership.role !== "guest" || cm !== null
          : cm !== null;
      if (!visible) continue;

      const lastReadTime = cm?.lastReadTime ?? 0;
      // Unread: messages newer than my lastReadTime, not mine, not deleted,
      // not thread replies (those don't appear in the main channel view).
      const recent = await ctx.db
        .query("messages")
        .withIndex("by_channel", (q) =>
          q.eq("channelId", channel._id).gt("_creationTime", lastReadTime)
        )
        .take(UNREAD_CAP * 2 + 2);
      let unreadCount = 0;
      for (const m of recent) {
        if (m.authorId === user._id) continue;
        if (m.deletedAt !== undefined) continue;
        if (m.parentId !== undefined) continue;
        unreadCount++;
        if (unreadCount >= UNREAD_CAP) break;
      }

      const lastMessage = await ctx.db
        .query("messages")
        .withIndex("by_channel", (q) => q.eq("channelId", channel._id))
        .order("desc")
        .filter((q) =>
          q.and(
            q.eq(q.field("deletedAt"), undefined),
            q.eq(q.field("parentId"), undefined)
          )
        )
        .first();

      out.push({
        _id: channel._id,
        _creationTime: channel._creationTime,
        workspaceId: channel.workspaceId,
        name: channel.name,
        topic: channel.topic,
        kind: channel.kind,
        isMember: cm !== null,
        unreadCount,
        lastMessageTime: lastMessage?._creationTime ?? null,
        dmOtherUser: await dmOtherUser(ctx, channel, user._id),
      });
    }
    // Stable order: channels/external/private alphabetical, then DMs by recency.
    return out.sort((a, b) => {
      const aDm = a.kind === "dm" ? 1 : 0;
      const bDm = b.kind === "dm" ? 1 : 0;
      if (aDm !== bDm) return aDm - bDm;
      if (aDm === 1)
        return (b.lastMessageTime ?? 0) - (a.lastMessageTime ?? 0);
      return a.name.localeCompare(b.name);
    });
  },
});

/** Create a channel (public "channel", "private", or "external"). */
export const create = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    name: v.string(),
    kind: v.union(
      v.literal("channel"),
      v.literal("private"),
      v.literal("external")
    ),
  },
  handler: async (ctx, { workspaceId, name, kind }) => {
    const { user, membership } = await requireWorkspaceMember(ctx, workspaceId);
    if (membership.role === "guest" || membership.role === "bot")
      throw new Error("Guests cannot create channels");
    const clean = name.trim().toLowerCase().replace(/\s+/g, "-");
    if (!clean) throw new Error("Channel name is required");
    const channelId = await ctx.db.insert("channels", {
      workspaceId,
      name: clean,
      kind,
      createdBy: user._id,
    });
    await ctx.db.insert("channelMembers", {
      channelId,
      userId: user._id,
      lastReadTime: Date.now(),
    });
    return channelId;
  },
});

/** Open (or reuse) a DM with another workspace member. Deduped via dmKey. */
export const openDm = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    otherUserId: v.id("users"),
  },
  handler: async (ctx, { workspaceId, otherUserId }) => {
    const { user, membership } = await requireWorkspaceMember(
      ctx,
      workspaceId
    );
    const other = await ctx.db.get(otherUserId);
    if (!other) throw new Error("User not found");
    const otherMembership = await ctx.db
      .query("members")
      .withIndex("by_workspace_user", (q) =>
        q.eq("workspaceId", workspaceId).eq("userId", otherUserId)
      )
      .unique();
    if (!otherMembership) throw new Error("User is not in this workspace");
    // If either side is a guest, they must already share a channel — guests
    // can only DM people from their external chats, and vice versa.
    if (
      otherUserId !== user._id &&
      (membership.role === "guest" || otherMembership.role === "guest")
    ) {
      const peers = await channelPeerIds(ctx, workspaceId, user._id);
      if (!peers.has(otherUserId))
        throw new Error("You can only message people from your shared chats");
    }

    const ids = [user._id, otherUserId].sort();
    const dmKey = `${workspaceId}:${ids.join(":")}`;
    const existing = await ctx.db
      .query("channels")
      .withIndex("by_dmKey", (q) => q.eq("dmKey", dmKey))
      .unique();
    if (existing) return existing._id;

    const channelId = await ctx.db.insert("channels", {
      workspaceId,
      name: "",
      kind: "dm",
      dmKey,
      createdBy: user._id,
    });
    await ctx.db.insert("channelMembers", {
      channelId,
      userId: user._id,
      lastReadTime: Date.now(),
    });
    if (otherUserId !== user._id) {
      await ctx.db.insert("channelMembers", {
        channelId,
        userId: otherUserId,
        lastReadTime: 0,
      });
    }
    return channelId;
  },
});

export const get = query({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const { user, channel, channelMembership } = await requireChannelAccess(
      ctx,
      channelId
    );
    const memberCount = (
      await ctx.db
        .query("channelMembers")
        .withIndex("by_channel", (q) => q.eq("channelId", channelId))
        .collect()
    ).length;
    return {
      ...channel,
      isMember: channelMembership !== null,
      memberCount,
      dmOtherUser: await dmOtherUser(ctx, channel, user._id),
    };
  },
});

/**
 * People in a channel, for the member-list popover. Public channels show
 * every workspace member (guests only if explicitly added); private/dm/
 * external channels show channelMembers. `external` marks workspace guests —
 * the client's people in an external chat.
 */
export const members = query({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const { channel } = await requireChannelAccess(ctx, channelId);
    const now = Date.now();
    const out: {
      userId: Id<"users">;
      name: string;
      imageUrl?: string;
      isBot: boolean;
      avatarEmoji: string | null;
      online: boolean;
      role: string | null;
      external: boolean;
    }[] = [];
    const seen = new Set<string>();
    const wsMembers = await ctx.db
      .query("members")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", channel.workspaceId))
      .collect();
    const roleByUser = new Map(wsMembers.map((m) => [m.userId, m.role]));

    async function push(userId: Id<"users">) {
      if (seen.has(userId)) return;
      seen.add(userId);
      const user = await ctx.db.get(userId);
      if (!user) return;
      const role = roleByUser.get(user._id) ?? null;
      let avatarEmoji: string | null = null;
      if (user.isBot) {
        const bot = await ctx.db
          .query("bots")
          .withIndex("by_user", (q) => q.eq("userId", user._id))
          .unique();
        avatarEmoji = bot?.avatarEmoji ?? null;
      }
      out.push({
        userId: user._id,
        name: user.name,
        imageUrl: user.imageUrl,
        isBot: user.isBot ?? false,
        avatarEmoji,
        online: isOnline(user, now),
        role,
        external: role === "guest",
      });
    }

    if (channel.kind === "channel") {
      for (const m of wsMembers) {
        if (m.role === "guest") continue; // guests need an explicit row
        await push(m.userId);
      }
    }
    const rows = await ctx.db
      .query("channelMembers")
      .withIndex("by_channel", (q) => q.eq("channelId", channelId))
      .collect();
    for (const r of rows) await push(r.userId);

    return out.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  },
});

/** Set (or clear) a channel topic. Any non-guest member may edit it. */
export const setTopic = mutation({
  args: { channelId: v.id("channels"), topic: v.string() },
  handler: async (ctx, { channelId, topic }) => {
    const { channel, membership } = await requireChannelAccess(ctx, channelId);
    if (channel.kind === "dm") throw new Error("DMs don't have topics");
    if (membership.role === "guest" || membership.role === "bot")
      throw new Error("Guests can't edit the topic");
    const clean = topic.trim().slice(0, 120);
    await ctx.db.patch(channelId, { topic: clean || undefined });
  },
});

/**
 * Mark channel read now. For public channels this lazily creates my
 * channelMembers row (used only for read-tracking).
 */
export const markRead = mutation({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const { user, channelMembership } = await requireChannelAccess(
      ctx,
      channelId
    );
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
  },
});

/** Join a public channel (creates my channelMembers row). */
export const join = mutation({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const { user, channel, membership, channelMembership } =
      await requireChannelAccess(ctx, channelId);
    if (channel.kind !== "channel")
      throw new Error("You need an invite to join this channel");
    if (membership.role === "guest")
      throw new Error("Guests cannot join other channels");
    if (channelMembership) return;
    await ctx.db.insert("channelMembers", {
      channelId,
      userId: user._id,
      lastReadTime: Date.now(),
    });
  },
});

/** Leave a channel (removes my channelMembers row). */
export const leave = mutation({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const { channel, channelMembership } = await requireChannelAccess(
      ctx,
      channelId
    );
    if (channel.kind === "dm") throw new Error("You can't leave a DM");
    if (channelMembership) await ctx.db.delete(channelMembership._id);
  },
});
