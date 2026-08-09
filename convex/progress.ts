import { query, mutation } from "./_generated/server";
import { v } from "convex/values";

// Build-progress tracking for the live progress page. Not app data.

export const list = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("progress").collect();
    return rows.sort((a, b) => a.piece.localeCompare(b.piece));
  },
});

export const remove = mutation({
  args: { piece: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("progress")
      .withIndex("by_piece", (q) => q.eq("piece", args.piece))
      .first();
    if (existing) await ctx.db.delete(existing._id);
  },
});

export const set = mutation({
  args: {
    piece: v.string(),
    status: v.string(),
    round: v.number(),
    note: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("progress")
      .withIndex("by_piece", (q) => q.eq("piece", args.piece))
      .first();
    const doc = { ...args, updatedAt: Date.now() };
    if (existing) await ctx.db.patch(existing._id, doc);
    else await ctx.db.insert("progress", doc);
  },
});
