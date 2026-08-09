import { mutation } from "./_generated/server";
import { v } from "convex/values";
import { requireChannelAccess } from "./helpers";

/** Toggle my reaction (add if absent, remove if present). */
export const toggle = mutation({
  args: { messageId: v.id("messages"), emoji: v.string() },
  handler: async (ctx, { messageId, emoji }) => {
    const message = await ctx.db.get(messageId);
    if (!message) throw new Error("Message not found");
    if (message.deletedAt !== undefined)
      throw new Error("Message was deleted");
    const { user } = await requireChannelAccess(ctx, message.channelId);
    const existing = await ctx.db
      .query("reactions")
      .withIndex("by_message_user_emoji", (q) =>
        q.eq("messageId", messageId).eq("userId", user._id).eq("emoji", emoji)
      )
      .unique();
    if (existing) {
      await ctx.db.delete(existing._id);
      return { added: false };
    }
    await ctx.db.insert("reactions", {
      messageId,
      channelId: message.channelId,
      userId: user._id,
      emoji,
    });
    return { added: true };
  },
});
