import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import {
  requireUser,
  getViewer,
  getWorkspaceMembership,
  isOnline,
  channelPeerIds,
} from "./helpers";

/** Create a workspace; creator becomes owner; seeds #general. */
export const create = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const user = await requireUser(ctx);
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Workspace name is required");
    const workspaceId = await ctx.db.insert("workspaces", {
      name: trimmed,
      createdBy: user._id,
    });
    await ctx.db.insert("members", {
      workspaceId,
      userId: user._id,
      role: "owner",
    });
    const generalChannelId = await ctx.db.insert("channels", {
      workspaceId,
      name: "general",
      kind: "channel",
      createdBy: user._id,
    });
    await ctx.db.insert("channelMembers", {
      channelId: generalChannelId,
      userId: user._id,
      lastReadTime: Date.now(),
    });
    return { workspaceId, generalChannelId };
  },
});

/** Workspaces the current user belongs to (with my role). */
export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) =>
        q.eq("tokenIdentifier", identity.tokenIdentifier)
      )
      .unique();
    if (!user) return [];
    const memberships = await ctx.db
      .query("members")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .collect();
    const out = [];
    for (const m of memberships) {
      const ws = await ctx.db.get(m.workspaceId);
      if (ws) out.push({ ...ws, role: m.role });
    }
    return out;
  },
});

/**
 * Workspace doc + my role, or null when I can't see it. Null (not a throw)
 * because a removed guest's client still subscribes to this for a moment —
 * the UI routes null to the access screen.
 */
export const get = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, { workspaceId }) => {
    const user = await getViewer(ctx);
    if (!user) return null;
    const membership = await getWorkspaceMembership(ctx, workspaceId, user._id);
    if (!membership) return null;
    const ws = await ctx.db.get(workspaceId);
    if (!ws) return null;
    return { ...ws, myRole: membership.role };
  },
});

/**
 * All members of the workspace with user docs + online flag.
 * Guests only see people who share a channel with them — the rest of the
 * workspace's roster is invisible to external collaborators.
 */
export const members = query({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, { workspaceId }) => {
    // Empty (not a throw) when access is gone — see workspaces.get.
    const user = await getViewer(ctx);
    if (!user) return [];
    const membership = await getWorkspaceMembership(ctx, workspaceId, user._id);
    if (!membership) return [];
    const rows = await ctx.db
      .query("members")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .collect();
    const visibleTo =
      membership.role === "guest"
        ? await channelPeerIds(ctx, workspaceId, user._id)
        : null;
    const now = Date.now();
    const out = [];
    for (const m of rows) {
      if (visibleTo && !visibleTo.has(m.userId)) continue;
      const user = await ctx.db.get(m.userId);
      if (!user) continue;
      out.push({
        userId: user._id,
        role: m.role,
        name: user.name,
        email: user.email,
        imageUrl: user.imageUrl,
        isBot: user.isBot ?? false,
        online: isOnline(user, now),
        lastSeenAt: user.lastSeenAt,
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },
});
