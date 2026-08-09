import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { requireUser } from "./helpers";

/** Short-lived URL the client POSTs the file to; response gives storageId. */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

/** Serving URL for a stored file (messages.list already includes fileUrl). */
export const getUrl = query({
  args: { fileId: v.id("_storage") },
  handler: async (ctx, { fileId }) => {
    await requireUser(ctx);
    return await ctx.storage.getUrl(fileId);
  },
});
