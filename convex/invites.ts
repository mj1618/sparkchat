import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import {
  requireWorkspaceMember,
  getWorkspaceMembership,
  getChannelMembership,
} from "./helpers";

function generateToken(): string {
  // URL-safe, unguessable. Invite URL: <app>/invite/<token>
  return (
    crypto.randomUUID().replace(/-/g, "") +
    crypto.randomUUID().replace(/-/g, "")
  ).slice(0, 40);
}

/**
 * Create an invite link token. With channelId → external/channel invite:
 * joiners become guests with access to only that channel. Without → full
 * workspace member invite.
 */
export const create = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    channelId: v.optional(v.id("channels")),
  },
  handler: async (ctx, { workspaceId, channelId }) => {
    const { user, membership } = await requireWorkspaceMember(ctx, workspaceId);
    if (membership.role === "guest" || membership.role === "bot")
      throw new Error("Guests cannot create invites");
    if (channelId) {
      const channel = await ctx.db.get(channelId);
      if (!channel || channel.workspaceId !== workspaceId)
        throw new Error("Channel not found in this workspace");
      if (channel.kind === "dm")
        throw new Error("Cannot create invites for DMs");
      // Only people in the channel may share it.
      if (channel.kind !== "channel") {
        const cm = await getChannelMembership(ctx, channelId, user._id);
        if (!cm) throw new Error("Join the channel before sharing it");
      }
      // One stable link per channel: reuse the existing active invite so the
      // owner can re-copy it any time and every joiner uses the same URL.
      const existing = await ctx.db
        .query("invites")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .collect();
      const active = existing.find(
        (i) => i.channelId === channelId && !i.revoked
      );
      if (active) return active.token;
    }
    const token = generateToken();
    await ctx.db.insert("invites", {
      token,
      workspaceId,
      channelId,
      role: channelId ? "guest" : "member",
      createdBy: user._id,
      uses: 0,
    });
    return token;
  },
});

/**
 * Revoke the current invite link and mint a fresh one. Anyone who could
 * create the link can rotate it (non-guest members). Old tokens immediately
 * stop working: preview returns null and accept throws for revoked invites,
 * but people who already joined keep their access.
 */
export const regenerate = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    channelId: v.optional(v.id("channels")),
  },
  handler: async (ctx, { workspaceId, channelId }) => {
    const { user, membership } = await requireWorkspaceMember(ctx, workspaceId);
    if (membership.role === "guest" || membership.role === "bot")
      throw new Error("Guests cannot manage invites");
    if (channelId) {
      const channel = await ctx.db.get(channelId);
      if (!channel || channel.workspaceId !== workspaceId)
        throw new Error("Channel not found in this workspace");
      if (channel.kind === "dm") throw new Error("DMs don't have invites");
    }
    const existing = await ctx.db
      .query("invites")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .collect();
    for (const invite of existing) {
      const sameTarget = channelId
        ? invite.channelId === channelId
        : invite.channelId === undefined;
      if (sameTarget && !invite.revoked)
        await ctx.db.patch(invite._id, { revoked: true });
    }
    const token = generateToken();
    await ctx.db.insert("invites", {
      token,
      workspaceId,
      channelId,
      role: channelId ? "guest" : "member",
      createdBy: user._id,
      uses: 0,
    });
    return token;
  },
});

/** Public preview of an invite (no auth): workspace/channel names. */
export const preview = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const invite = await ctx.db
      .query("invites")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    if (!invite || invite.revoked) return null;
    const workspace = await ctx.db.get(invite.workspaceId);
    if (!workspace) return null;
    const channel = invite.channelId
      ? await ctx.db.get(invite.channelId)
      : null;
    const inviter = await ctx.db.get(invite.createdBy);
    return {
      workspaceName: workspace.name,
      channelName: channel?.name ?? null,
      role: invite.role,
      invitedBy: inviter?.name ?? null,
    };
  },
});

/**
 * Accept an invite. Idempotent: already a member → returns the same result.
 * Channel invites → role guest + channelMembers row for that channel only.
 * Workspace invites → role member.
 * Returns { workspaceId, channelId } (channelId null for workspace invites).
 */
export const accept = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not authenticated");
    // Upsert the user — accept may run before users.ensureUser on first visit.
    let user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) =>
        q.eq("tokenIdentifier", identity.tokenIdentifier)
      )
      .unique();
    if (!user) {
      const name =
        identity.name ??
        identity.nickname ??
        (identity.email ? identity.email.split("@")[0] : "Someone");
      const userId = await ctx.db.insert("users", {
        tokenIdentifier: identity.tokenIdentifier,
        name,
        email: identity.email,
        imageUrl: identity.pictureUrl,
        lastSeenAt: Date.now(),
      });
      user = (await ctx.db.get(userId))!;
    }

    const invite = await ctx.db
      .query("invites")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    if (!invite || invite.revoked) throw new Error("Invite is invalid or revoked");
    if (invite.channelId) {
      const channel = await ctx.db.get(invite.channelId);
      if (!channel) throw new Error("Invite channel no longer exists");
    }

    const existing = await getWorkspaceMembership(
      ctx,
      invite.workspaceId,
      user._id
    );
    if (!existing) {
      await ctx.db.insert("members", {
        workspaceId: invite.workspaceId,
        userId: user._id,
        role: invite.role,
      });
      await ctx.db.patch(invite._id, { uses: invite.uses + 1 });
    } else if (existing.role === "guest" && invite.role === "member") {
      // Upgrade a guest accepting a full workspace invite.
      await ctx.db.patch(existing._id, { role: "member" });
      await ctx.db.patch(invite._id, { uses: invite.uses + 1 });
    }

    // Channel invite: ensure a channelMembers row for that channel (idempotent).
    if (invite.channelId) {
      const cm = await ctx.db
        .query("channelMembers")
        .withIndex("by_channel_user", (q) =>
          q.eq("channelId", invite.channelId!).eq("userId", user!._id)
        )
        .unique();
      if (!cm) {
        await ctx.db.insert("channelMembers", {
          channelId: invite.channelId,
          userId: user._id,
          lastReadTime: 0,
        });
      }
    }

    return { workspaceId: invite.workspaceId, channelId: invite.channelId ?? null };
  },
});
