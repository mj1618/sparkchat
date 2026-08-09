import { internalMutation } from "./_generated/server";
import { v } from "convex/values";

/**
 * Dev-only helpers (internal — not callable from clients). Simulate a second
 * workspace member from the CLI so realtime behavior (unread badges, typing
 * indicators, DMs) can be exercised without a second browser session:
 *   npx convex run devtools:seedBuddy '{"workspaceId":"..."}'
 *   npx convex run devtools:say '{"channelId":"...","text":"hi"}'
 *   npx convex run devtools:type '{"channelId":"..."}'
 */

const BUDDY_TOKEN = "devtools|buddy";

async function getBuddy(ctx: { db: any }) {
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q: any) => q.eq("tokenIdentifier", BUDDY_TOKEN))
    .unique();
}

export const seedBuddy = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  handler: async (ctx, { workspaceId }) => {
    let buddy = await getBuddy(ctx);
    if (!buddy) {
      const id = await ctx.db.insert("users", {
        tokenIdentifier: BUDDY_TOKEN,
        name: "Marco Rossi",
        lastSeenAt: Date.now(),
      });
      buddy = await ctx.db.get(id);
    } else {
      await ctx.db.patch(buddy._id, { lastSeenAt: Date.now() });
    }
    const existing = await ctx.db
      .query("members")
      .withIndex("by_workspace_user", (q) =>
        q.eq("workspaceId", workspaceId).eq("userId", buddy!._id)
      )
      .unique();
    if (!existing) {
      await ctx.db.insert("members", {
        workspaceId,
        userId: buddy!._id,
        role: "member",
      });
    }
    return buddy!._id;
  },
});

export const say = internalMutation({
  args: { channelId: v.id("channels"), text: v.string() },
  handler: async (ctx, { channelId, text }) => {
    const buddy = await getBuddy(ctx);
    if (!buddy) throw new Error("Run devtools:seedBuddy first");
    await ctx.db.patch(buddy._id, { lastSeenAt: Date.now() });
    return await ctx.db.insert("messages", {
      channelId,
      authorId: buddy._id,
      text,
    });
  },
});

export const type = internalMutation({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const buddy = await getBuddy(ctx);
    if (!buddy) throw new Error("Run devtools:seedBuddy first");
    const existing = await ctx.db
      .query("typing")
      .withIndex("by_channel_user", (q) =>
        q.eq("channelId", channelId).eq("userId", buddy._id)
      )
      .unique();
    if (existing) await ctx.db.patch(existing._id, { updatedAt: Date.now() });
    else
      await ctx.db.insert("typing", {
        channelId,
        userId: buddy._id,
        updatedAt: Date.now(),
      });
  },
});
