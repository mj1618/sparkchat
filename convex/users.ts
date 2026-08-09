import { query, mutation, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { requireUser } from "./helpers";

/**
 * Clerk hands every user a generated placeholder avatar (img.clerk.com URL
 * whose payload decodes to {"type":"default",...}). Storing it would make
 * everyone share the same generic face — drop it so the UI renders our own
 * initials avatars instead. Real uploaded photos pass through.
 */
function realImageUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const m = url.match(/^https:\/\/img\.clerk\.com\/([A-Za-z0-9_-]+={0,2})/);
  if (m) {
    try {
      const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
      const payload = JSON.parse(atob(b64)) as { type?: string };
      if (payload.type === "default") return undefined;
    } catch {
      // not a decodable payload — treat as a real image
    }
  }
  return url;
}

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
    const imageUrl = realImageUrl(identity.pictureUrl);
    if (existing) {
      const patch: Record<string, unknown> = {};
      if (existing.name !== name) patch.name = name;
      if (identity.email && existing.email !== identity.email)
        patch.email = identity.email;
      if (existing.imageUrl !== imageUrl) patch.imageUrl = imageUrl;
      if (Object.keys(patch).length > 0) await ctx.db.patch(existing._id, patch);
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email: identity.email,
      imageUrl,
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

/** Rename myself (used by the account menu). Clerk is updated client-side. */
export const updateName = mutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const user = await requireUser(ctx);
    const clean = name.trim().replace(/\s+\.$/, "").slice(0, 60);
    if (!clean) throw new Error("Name is required");
    await ctx.db.patch(user._id, { name: clean });
  },
});

/** One-off cleanup: drop stored Clerk placeholder avatars from all users. */
export const scrubDefaultAvatars = internalMutation({
  args: {},
  handler: async (ctx) => {
    const users = await ctx.db.query("users").collect();
    let n = 0;
    for (const u of users) {
      if (u.imageUrl && realImageUrl(u.imageUrl) === undefined) {
        await ctx.db.patch(u._id, { imageUrl: undefined });
        n++;
      }
    }
    return n;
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
