import type { QueryCtx, MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";

type Ctx = QueryCtx | MutationCtx;

/**
 * Authenticated user row, or null. Reactive queries a client may
 * legitimately lose access to mid-session (guest ejection, sign-out races)
 * should use this + return null/empty instead of throwing, so the removed
 * client's console stays clean while its subscriptions re-run.
 */
export async function getViewer(ctx: Ctx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q) =>
      q.eq("tokenIdentifier", identity.tokenIdentifier)
    )
    .unique();
}

/**
 * Non-throwing channel access check: null when the viewer can't currently
 * read the channel (removed guest, deleted channel, signed out). Mirrors
 * requireChannelAccess's rules exactly.
 */
export async function getChannelAccess(
  ctx: Ctx,
  channelId: Id<"channels">
): Promise<{
  user: Doc<"users">;
  channel: Doc<"channels">;
  membership: Doc<"members">;
  channelMembership: Doc<"channelMembers"> | null;
} | null> {
  const user = await getViewer(ctx);
  if (!user) return null;
  const channel = await ctx.db.get(channelId);
  if (!channel) return null;
  const membership = await getWorkspaceMembership(
    ctx,
    channel.workspaceId,
    user._id
  );
  if (!membership) return null;
  const channelMembership = await getChannelMembership(ctx, channelId, user._id);
  if (channel.kind === "channel" || channel.kind === "external") {
    if (membership.role === "guest" && !channelMembership) return null;
  } else {
    if (!channelMembership) return null;
  }
  return { user, channel, membership, channelMembership };
}

/** Authenticated user row, or throw. Every function starts here. */
export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Not authenticated");
  const user = await ctx.db
    .query("users")
    .withIndex("by_token", (q) =>
      q.eq("tokenIdentifier", identity.tokenIdentifier)
    )
    .unique();
  if (!user) throw new Error("User not found — call users.ensureUser first");
  return user;
}

export async function getWorkspaceMembership(
  ctx: Ctx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">
): Promise<Doc<"members"> | null> {
  return await ctx.db
    .query("members")
    .withIndex("by_workspace_user", (q) =>
      q.eq("workspaceId", workspaceId).eq("userId", userId)
    )
    .unique();
}

/** Throw unless the current user is a member of the workspace. */
export async function requireWorkspaceMember(
  ctx: Ctx,
  workspaceId: Id<"workspaces">
): Promise<{ user: Doc<"users">; membership: Doc<"members"> }> {
  const user = await requireUser(ctx);
  const membership = await getWorkspaceMembership(ctx, workspaceId, user._id);
  if (!membership) throw new Error("Not a member of this workspace");
  return { user, membership };
}

export async function getChannelMembership(
  ctx: Ctx,
  channelId: Id<"channels">,
  userId: Id<"users">
): Promise<Doc<"channelMembers"> | null> {
  return await ctx.db
    .query("channelMembers")
    .withIndex("by_channel_user", (q) =>
      q.eq("channelId", channelId).eq("userId", userId)
    )
    .unique();
}

/**
 * Throw unless the current user can read/post in the channel.
 * - kind "channel" (public) and "external": any non-guest workspace member;
 *   guests need a channelMembers row. (External chats behave like public
 *   channels for the host team — any teammate can open and join them — while
 *   guests are pinned to exactly the channels they were invited to.)
 * - private / dm: channelMembers row required.
 */
export async function requireChannelAccess(
  ctx: Ctx,
  channelId: Id<"channels">
): Promise<{
  user: Doc<"users">;
  channel: Doc<"channels">;
  membership: Doc<"members">;
  channelMembership: Doc<"channelMembers"> | null;
}> {
  const user = await requireUser(ctx);
  const channel = await ctx.db.get(channelId);
  if (!channel) throw new Error("Channel not found");
  const membership = await getWorkspaceMembership(
    ctx,
    channel.workspaceId,
    user._id
  );
  if (!membership) throw new Error("Not a member of this workspace");
  const channelMembership = await getChannelMembership(ctx, channelId, user._id);
  if (channel.kind === "channel" || channel.kind === "external") {
    if (membership.role === "guest" && !channelMembership)
      throw new Error("No access to this channel");
  } else {
    if (!channelMembership) throw new Error("No access to this channel");
  }
  return { user, channel, membership, channelMembership };
}

/**
 * User ids that share at least one channel (of any kind) in this workspace
 * with the given user — always includes the user themself. Used to scope
 * what guests can see: guests only "know about" people in their channels.
 */
export async function channelPeerIds(
  ctx: Ctx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">
): Promise<Set<Id<"users">>> {
  const peers = new Set<Id<"users">>([userId]);
  const mine = await ctx.db
    .query("channelMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const cm of mine) {
    const channel = await ctx.db.get(cm.channelId);
    if (!channel || channel.workspaceId !== workspaceId) continue;
    const rows = await ctx.db
      .query("channelMembers")
      .withIndex("by_channel", (q) => q.eq("channelId", cm.channelId))
      .collect();
    for (const r of rows) peers.add(r.userId);
  }
  return peers;
}

export const ONLINE_WINDOW_MS = 60_000;

export function isOnline(user: Doc<"users">, now: number): boolean {
  return !!user.lastSeenAt && now - user.lastSeenAt < ONLINE_WINDOW_MS;
}
