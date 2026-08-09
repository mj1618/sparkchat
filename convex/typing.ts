import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { getChannelAccess } from "./helpers";

const TYPING_WINDOW_MS = 4_000;

/**
 * Typing is best-effort presence: every function here silently no-ops /
 * returns empty when the viewer can't (or can no longer) read the channel,
 * so an ejected guest's in-flight typing calls never spray console errors.
 */

/** Upsert my typing indicator (client should throttle to ~1-2s). */
export const set = mutation({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const access = await getChannelAccess(ctx, channelId);
    if (!access) return;
    const { user } = access;
    const existing = await ctx.db
      .query("typing")
      .withIndex("by_channel_user", (q) =>
        q.eq("channelId", channelId).eq("userId", user._id)
      )
      .unique();
    if (existing) await ctx.db.patch(existing._id, { updatedAt: Date.now() });
    else
      await ctx.db.insert("typing", {
        channelId,
        userId: user._id,
        updatedAt: Date.now(),
      });
  },
});

/** Remove my typing indicator. */
export const clear = mutation({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const access = await getChannelAccess(ctx, channelId);
    if (!access) return;
    const { user } = access;
    const existing = await ctx.db
      .query("typing")
      .withIndex("by_channel_user", (q) =>
        q.eq("channelId", channelId).eq("userId", user._id)
      )
      .unique();
    if (existing) await ctx.db.delete(existing._id);
  },
});

/** Names of OTHER users typing within the last 4 seconds. */
export const list = query({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const access = await getChannelAccess(ctx, channelId);
    if (!access) return [];
    const { user } = access;
    const cutoff = Date.now() - TYPING_WINDOW_MS;
    const rows = await ctx.db
      .query("typing")
      .withIndex("by_channel", (q) => q.eq("channelId", channelId))
      .collect();
    const names: string[] = [];
    for (const row of rows) {
      if (row.userId === user._id) continue;
      if (row.updatedAt < cutoff) continue;
      const u = await ctx.db.get(row.userId);
      if (u) names.push(u.name);
    }
    return names;
  },
});
