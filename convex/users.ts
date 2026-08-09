import { query, mutation } from "./_generated/server";
import { requireUser } from "./helpers";

/** Upsert the current user from their Clerk identity. Call on app load. */
export const ensureUser = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not authenticated");
    const rawName =
      identity.name ??
      identity.nickname ??
      (identity.email ? identity.email.split("@")[0] : "Someone");
    // Our sign-up form collects one "name" field; when it holds a single
    // word we store "." as the (required) Clerk last name. Strip it here.
    const name = rawName.replace(/\s+\.$/, "");
    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) =>
        q.eq("tokenIdentifier", identity.tokenIdentifier)
      )
      .unique();
    if (existing) {
      const patch: Record<string, unknown> = {};
      if (existing.name !== name) patch.name = name;
      if (identity.email && existing.email !== identity.email)
        patch.email = identity.email;
      if (identity.pictureUrl && existing.imageUrl !== identity.pictureUrl)
        patch.imageUrl = identity.pictureUrl;
      if (Object.keys(patch).length > 0) await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email: identity.email,
      imageUrl: identity.pictureUrl,
      lastSeenAt: Date.now(),
    });
  },
});

/** The current user's doc, or null if not signed in / not ensured yet. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    return await ctx.db
      .query("users")
      .withIndex("by_token", (q) =>
        q.eq("tokenIdentifier", identity.tokenIdentifier)
      )
      .unique();
  },
});

/** Presence ping. Online = lastSeenAt within 60s. */
export const heartbeat = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    await ctx.db.patch(user._id, { lastSeenAt: Date.now() });
  },
});
