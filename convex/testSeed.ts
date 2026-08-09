import { internalMutation } from "./_generated/server";

/**
 * Internal smoke test: exercises the same index queries and write shapes the
 * public functions use (which require auth and can't run from the CLI).
 * Seeds, asserts, and cleans up after itself. Run:
 *   npx convex run testSeed:smoke
 */
export const smoke = internalMutation({
  args: {},
  handler: async (ctx) => {
    const results: Record<string, string> = {};
    const cleanup: { table: string; id: any }[] = [];
    const track = (table: string, id: any) => {
      cleanup.push({ table, id });
      return id;
    };

    try {
      // Users
      const aliceId = track(
        "users",
        await ctx.db.insert("users", {
          tokenIdentifier: "test|alice",
          name: "Alice Test",
          lastSeenAt: Date.now(),
        })
      );
      const bobId = track(
        "users",
        await ctx.db.insert("users", {
          tokenIdentifier: "test|bob",
          name: "Bob Test",
        })
      );
      const byToken = await ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", "test|alice"))
        .unique();
      results.userByToken = byToken?._id === aliceId ? "ok" : "FAIL";

      // Workspace + members
      const wsId = track(
        "workspaces",
        await ctx.db.insert("workspaces", {
          name: "Test WS",
          createdBy: aliceId,
        })
      );
      track(
        "members",
        await ctx.db.insert("members", {
          workspaceId: wsId,
          userId: aliceId,
          role: "owner",
        })
      );
      track(
        "members",
        await ctx.db.insert("members", {
          workspaceId: wsId,
          userId: bobId,
          role: "member",
        })
      );
      const membership = await ctx.db
        .query("members")
        .withIndex("by_workspace_user", (q) =>
          q.eq("workspaceId", wsId).eq("userId", bobId)
        )
        .unique();
      results.membershipLookup = membership?.role === "member" ? "ok" : "FAIL";

      // Channel + messages + unread computation shape
      const chId = track(
        "channels",
        await ctx.db.insert("channels", {
          workspaceId: wsId,
          name: "general",
          kind: "channel",
          createdBy: aliceId,
        })
      );
      const lastRead = Date.now() - 1;
      const m1 = track(
        "messages",
        await ctx.db.insert("messages", {
          channelId: chId,
          authorId: bobId,
          text: "hello",
        })
      );
      const m2 = track(
        "messages",
        await ctx.db.insert("messages", {
          channelId: chId,
          authorId: aliceId,
          text: "my own",
        })
      );
      const m3 = track(
        "messages",
        await ctx.db.insert("messages", {
          channelId: chId,
          authorId: bobId,
          text: "reply",
          parentId: m1,
        })
      );
      const recent = await ctx.db
        .query("messages")
        .withIndex("by_channel", (q) =>
          q.eq("channelId", chId).gt("_creationTime", lastRead)
        )
        .take(200);
      let unread = 0;
      for (const m of recent) {
        if (m.authorId === aliceId) continue;
        if (m.deletedAt !== undefined) continue;
        if (m.parentId !== undefined) continue;
        unread++;
      }
      results.unreadCount = unread === 1 ? "ok" : `FAIL (${unread})`;

      // replyCount bump + thread listing
      await ctx.db.patch(m1, { replyCount: 1 });
      const replies = await ctx.db
        .query("messages")
        .withIndex("by_parent", (q) => q.eq("parentId", m1))
        .collect();
      results.threadReplies =
        replies.length === 1 && replies[0]._id === m3 ? "ok" : "FAIL";

      // lastMessage query shape (desc + filter)
      const last = await ctx.db
        .query("messages")
        .withIndex("by_channel", (q) => q.eq("channelId", chId))
        .order("desc")
        .filter((q) =>
          q.and(
            q.eq(q.field("deletedAt"), undefined),
            q.eq(q.field("parentId"), undefined)
          )
        )
        .first();
      results.lastMessage = last?._id === m2 ? "ok" : "FAIL";

      // Reaction toggle shape
      track(
        "reactions",
        await ctx.db.insert("reactions", {
          messageId: m1,
          channelId: chId,
          userId: aliceId,
          emoji: "👍",
        })
      );
      const rx = await ctx.db
        .query("reactions")
        .withIndex("by_message_user_emoji", (q) =>
          q.eq("messageId", m1).eq("userId", aliceId).eq("emoji", "👍")
        )
        .unique();
      results.reactionLookup = rx ? "ok" : "FAIL";

      // DM dedupe key
      const ids = [aliceId, bobId].sort();
      const dmKey = `${wsId}:${ids.join(":")}`;
      const dmId = track(
        "channels",
        await ctx.db.insert("channels", {
          workspaceId: wsId,
          name: "",
          kind: "dm",
          dmKey,
          createdBy: aliceId,
        })
      );
      const dmHit = await ctx.db
        .query("channels")
        .withIndex("by_dmKey", (q) => q.eq("dmKey", dmKey))
        .unique();
      results.dmDedupe = dmHit?._id === dmId ? "ok" : "FAIL";

      // Invite token lookup
      const token = crypto.randomUUID().replace(/-/g, "");
      track(
        "invites",
        await ctx.db.insert("invites", {
          token,
          workspaceId: wsId,
          role: "member",
          createdBy: aliceId,
          uses: 0,
        })
      );
      const inv = await ctx.db
        .query("invites")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique();
      results.inviteLookup = inv?.uses === 0 ? "ok" : "FAIL";

      // Typing upsert shape
      track(
        "typing",
        await ctx.db.insert("typing", {
          channelId: chId,
          userId: bobId,
          updatedAt: Date.now(),
        })
      );
      const typingRow = await ctx.db
        .query("typing")
        .withIndex("by_channel_user", (q) =>
          q.eq("channelId", chId).eq("userId", bobId)
        )
        .unique();
      results.typingLookup = typingRow ? "ok" : "FAIL";

      // channelMembers lookup
      track(
        "channelMembers",
        await ctx.db.insert("channelMembers", {
          channelId: chId,
          userId: aliceId,
          lastReadTime: Date.now(),
        })
      );
      const cm = await ctx.db
        .query("channelMembers")
        .withIndex("by_channel_user", (q) =>
          q.eq("channelId", chId).eq("userId", aliceId)
        )
        .unique();
      results.channelMemberLookup = cm ? "ok" : "FAIL";
    } finally {
      for (const { id } of cleanup.reverse()) {
        try {
          await ctx.db.delete(id);
        } catch {
          // already deleted
        }
      }
    }
    return results;
  },
});
