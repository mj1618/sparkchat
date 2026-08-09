import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  requireWorkspaceMember,
  requireChannelAccess,
  getChannelAccess,
  getChannelMembership,
  getViewer,
  getWorkspaceMembership,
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
 * External chats are visible to every non-guest member (like public
 * channels) so teammates can find and join a client chat.
 */
export const listForWorkspace = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, { workspaceId }) => {
    // Empty (not a throw) when the viewer lost workspace access — a removed
    // guest's live subscription re-runs this before the UI unmounts it.
    const user = await getViewer(ctx);
    if (!user) return [];
    const membership = await getWorkspaceMembership(ctx, workspaceId, user._id);
    if (!membership) return [];
    const channels = await ctx.db
      .query("channels")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .collect();
    const out = [];
    for (const channel of channels) {
      const cm = await getChannelMembership(ctx, channel._id, user._id);
      const visible =
        channel.kind === "channel" || channel.kind === "external"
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
    // Null (not a throw) when the viewer can't read this channel — the UI
    // shows the access screen; a just-ejected guest's console stays clean.
    const access = await getChannelAccess(ctx, channelId);
    if (!access) return null;
    const { user, channel, channelMembership } = access;
    // Count exactly who the members popover lists (bots included): for public
    // channels, every non-guest human workspace member plus explicit
    // channelMembers rows (guests, bots, read-tracking rows) deduped; for
    // private/dm/external channels, the channelMembers rows.
    const cmRows = await ctx.db
      .query("channelMembers")
      .withIndex("by_channel", (q) => q.eq("channelId", channelId))
      .collect();
    const memberIds = new Set(cmRows.map((r) => r.userId));
    if (channel.kind === "channel") {
      const wsMembers = await ctx.db
        .query("members")
        .withIndex("by_workspace", (q) =>
          q.eq("workspaceId", channel.workspaceId)
        )
        .collect();
      for (const m of wsMembers) {
        if (m.role === "guest" || m.role === "bot") continue;
        memberIds.add(m.userId);
      }
    }
    const memberCount = memberIds.size;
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
 *
 * Labels are viewer-relative: `badge` marks people on the *other* side of an
 * external chat from the viewer's perspective — a host teammate sees guests
 * badged "External"; a guest sees the host team badged with the workspace
 * name (and their own teammates unbadged). `removable` is true when the
 * viewer (owner/admin) may eject that member from this channel.
 */
export const members = query({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    // Empty (not a throw) when access is gone — see channels.get.
    const access = await getChannelAccess(ctx, channelId);
    if (!access) return [];
    const { channel, membership } = access;
    const workspace = await ctx.db.get(channel.workspaceId);
    const workspaceName = workspace?.name ?? "Workspace";
    const viewerIsGuest = membership.role === "guest";
    const canModerate =
      membership.role === "owner" || membership.role === "admin";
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
      badge: string | null;
      removable: boolean;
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
      const isGuest = role === "guest";
      // Viewer-relative org badge: mark the people on the other side.
      const badge = user.isBot
        ? null
        : viewerIsGuest
          ? isGuest
            ? null
            : workspaceName
          : isGuest
            ? "External"
            : null;
      out.push({
        userId: user._id,
        name: user.name,
        imageUrl: user.imageUrl,
        isBot: user.isBot ?? false,
        avatarEmoji,
        online: isOnline(user, now),
        role,
        external: isGuest,
        badge,
        removable:
          canModerate && isGuest && channel.kind !== "dm" && !user.isBot,
      });
    }

    if (channel.kind === "channel") {
      for (const m of wsMembers) {
        // Guests and bots need an explicit channelMembers row — a bot in the
        // workspace is only a member of channels it was installed into.
        if (m.role === "guest" || m.role === "bot") continue;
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
    // Best-effort bookkeeping: silently no-op if access just went away
    // (an ejected guest's client fires this on focus before it unmounts).
    const access = await getChannelAccess(ctx, channelId);
    if (!access) return;
    const { user, channelMembership } = access;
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

/** Join a public channel or external chat (creates my channelMembers row). */
export const join = mutation({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const { user, channel, membership, channelMembership } =
      await requireChannelAccess(ctx, channelId);
    if (channel.kind !== "channel" && channel.kind !== "external")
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

/**
 * Remove a guest from a channel. Owner/admin only; targets must be workspace
 * guests (teammates use leave). If the guest is left with no channels in the
 * workspace, their membership row is deleted too, so a revoked client loses
 * the workspace entirely — live, since their subscriptions re-run.
 */
export const removeGuest = mutation({
  args: { channelId: v.id("channels"), userId: v.id("users") },
  handler: async (ctx, { channelId, userId }) => {
    const { channel, membership } = await requireChannelAccess(ctx, channelId);
    if (membership.role !== "owner" && membership.role !== "admin")
      throw new Error("Only owners and admins can remove people");
    if (channel.kind === "dm") throw new Error("You can't remove people from a DM");
    const targetMembership = await getWorkspaceMembership(
      ctx,
      channel.workspaceId,
      userId
    );
    if (!targetMembership || targetMembership.role !== "guest")
      throw new Error("Only guests can be removed from a chat");

    const cm = await getChannelMembership(ctx, channelId, userId);
    if (cm) await ctx.db.delete(cm._id);

    // Also clear any stale typing indicator so they don't linger on screen.
    const typingRow = await ctx.db
      .query("typing")
      .withIndex("by_channel_user", (q) =>
        q.eq("channelId", channelId).eq("userId", userId)
      )
      .unique();
    if (typingRow) await ctx.db.delete(typingRow._id);

    // If they no longer belong to any channel here, drop workspace membership.
    const remaining = await ctx.db
      .query("channelMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    let hasChannelHere = false;
    for (const row of remaining) {
      const c = await ctx.db.get(row.channelId);
      if (c && c.workspaceId === channel.workspaceId) {
        hasChannelHere = true;
        break;
      }
    }
    if (!hasChannelHere) await ctx.db.delete(targetMembership._id);
  },
});
