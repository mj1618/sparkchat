import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  users: defineTable({
    // Clerk `tokenIdentifier` (issuer|subject) — unique per identity
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    isBot: v.optional(v.boolean()),
    lastSeenAt: v.optional(v.number()),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  workspaces: defineTable({
    name: v.string(),
    imageUrl: v.optional(v.string()),
    createdBy: v.id("users"),
  }),

  members: defineTable({
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    role: v.union(
      v.literal("owner"),
      v.literal("admin"),
      v.literal("member"),
      v.literal("guest"), // external collaborators — only see shared channels
      v.literal("bot")
    ),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_user", ["userId"])
    .index("by_workspace_user", ["workspaceId", "userId"]),

  channels: defineTable({
    workspaceId: v.id("workspaces"),
    name: v.string(), // for DMs, empty string (name derived from members)
    topic: v.optional(v.string()),
    kind: v.union(
      v.literal("channel"), // public channel — all workspace members
      v.literal("private"), // membership via channelMembers
      v.literal("dm"), // direct message — membership via channelMembers
      v.literal("external") // shared with guests from another org
    ),
    dmKey: v.optional(v.string()), // sorted userIds joined with ":" for dedupe
    createdBy: v.id("users"),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_dmKey", ["dmKey"]),

  channelMembers: defineTable({
    channelId: v.id("channels"),
    userId: v.id("users"),
    lastReadTime: v.number(), // _creationTime of last message the user has read
  })
    .index("by_channel", ["channelId"])
    .index("by_user", ["userId"])
    .index("by_channel_user", ["channelId", "userId"]),

  messages: defineTable({
    channelId: v.id("channels"),
    authorId: v.id("users"),
    text: v.string(),
    editedAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    parentId: v.optional(v.id("messages")), // thread replies
    replyCount: v.optional(v.number()), // denormalized, on thread parents
    fileId: v.optional(v.id("_storage")),
    fileName: v.optional(v.string()),
    fileType: v.optional(v.string()),
    fileSize: v.optional(v.number()), // bytes, for attachment cards
    system: v.optional(v.boolean()), // "X joined" etc.
  })
    .index("by_channel", ["channelId"])
    .index("by_parent", ["parentId"])
    .searchIndex("search_text", {
      searchField: "text",
      filterFields: ["channelId"],
    }),

  reactions: defineTable({
    messageId: v.id("messages"),
    channelId: v.id("channels"),
    userId: v.id("users"),
    emoji: v.string(),
  })
    .index("by_message", ["messageId"])
    .index("by_channel", ["channelId"])
    .index("by_message_user_emoji", ["messageId", "userId", "emoji"]),

  typing: defineTable({
    channelId: v.id("channels"),
    userId: v.id("users"),
    updatedAt: v.number(),
  })
    .index("by_channel", ["channelId"])
    .index("by_channel_user", ["channelId", "userId"]),

  invites: defineTable({
    token: v.string(),
    workspaceId: v.id("workspaces"),
    // when set, the invite is to an external shared channel: joiners become
    // guests with access to only this channel
    channelId: v.optional(v.id("channels")),
    role: v.union(v.literal("member"), v.literal("guest")),
    createdBy: v.id("users"),
    revoked: v.optional(v.boolean()),
    uses: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_workspace", ["workspaceId"]),

  bots: defineTable({
    userId: v.id("users"), // the bot's user row (isBot: true)
    name: v.string(),
    description: v.optional(v.string()),
    avatarEmoji: v.optional(v.string()),
    webhookUrl: v.optional(v.string()), // outbound: we POST events here
    lastWebhookStatus: v.optional(v.string()), // "ok" | "failed" — last delivery
    lastWebhookAt: v.optional(v.number()), // timestamp of last delivery attempt
    apiToken: v.string(), // inbound: bot authenticates with this token
    createdBy: v.id("users"),
    isPublic: v.optional(v.boolean()), // listed in the bot directory
  })
    .index("by_apiToken", ["apiToken"])
    .index("by_creator", ["createdBy"])
    .index("by_user", ["userId"]),

  // build-progress entries for the live progress page (not app data)
  progress: defineTable({
    piece: v.string(),
    status: v.string(), // building | critiquing | won | lost | blocked
    round: v.number(),
    note: v.string(),
    updatedAt: v.number(),
  }).index("by_piece", ["piece"]),
});
