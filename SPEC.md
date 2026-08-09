# Spark Chat — build spec (read me first)

Team chat for small businesses. Bar: a blind judge comparing screenshots of our
flows vs real Slack / Telegram Web must not be able to tell ours isn't a real
product — and ours must be judged **simpler**. Simplicity wins every tie.

## Live infrastructure (already set up — do not recreate)
- Convex dev deployment: `cheerful-elephant-965` (linked via `.env.local` at repo root).
  Deploy backend: `npx convex dev --once` from repo root. NEVER run the watching `convex dev`.
- Web app: `web/` (Vite + React + TS). Public URL: https://mj1618.github.io/sparkchat/
  Deploy web: `./scripts/deploy-web.sh` (builds + force-pushes gh-pages; live ~30s later).
- GitHub: https://github.com/mj1618/sparkchat — commit to `main` as you go.
- Clerk (TEMPORARY dev instance `helpful-owl-39` until the real keys are available):
  publishable key in `web/.env.local`; Convex `CLERK_JWT_ISSUER_DOMAIN` already set.
  JWT template name: `convex`.
- Test accounts: Clerk dev instances accept emails like `judy+clerk_test@example.com`
  with OTP code `424242` — no real email needed. Use these for all testing.
- Progress board (update at start/end of your task):
  `npx convex run progress:set '{"piece":"<piece>","status":"building|critiquing|won|blocked","round":<n>,"note":"<short note>"}'`
  Board: https://cheerful-elephant-965.convex.site/progress

## Product pillars
1. **Workspaces** you join by invite link and switch in one click (left rail, Slack-style).
2. **Channels** (public/private), **DMs**, threads, reactions, edits/deletes, file attach.
3. **External chats**: an `external` channel whose invite link makes joiners *guests*
   (they see only that channel). Comp: Slack Connect — ours must be far simpler:
   one link, whole client team can join.
4. **Bots as first-class citizens**: create a bot, get an API token + webhook URL,
   invite it to channels like a person. Inbound: HTTP + MCP server endpoints on
   convex.site. Outbound: webhook POST on new messages in its channels.
   Comp: Slack app install flow — ours must be one screen.
5. **It actually works**: two browsers, sub-second round trip, live typing
   indicators, correct unread badges everywhere.

## Backend contract (convex/) — function names the UI depends on
- `users.ts`: `ensureUser` mutation (upsert from identity, call on app load);
  `me` query; `heartbeat` mutation (sets lastSeenAt; online = within 60s).
- `workspaces.ts`: `create(name)` (creator becomes owner + seeds #general),
  `listMine`, `get(workspaceId)`, `members(workspaceId)` (with user docs + online).
- `channels.ts`: `listForWorkspace(workspaceId)` → channels visible to me with
  `unreadCount` and `lastMessageTime`; `create(workspaceId, name, kind)`;
  `openDm(workspaceId, otherUserId)` (dedupe via dmKey); `get(channelId)`;
  `markRead(channelId)`; `join/leave`.
- `messages.ts`: `list(channelId, paginationOpts)` (newest last, joined with author
  name/avatar + reactions); `send(channelId, text, parentId?, fileId?...)`;
  `edit`, `remove` (soft delete); `listThread(parentId)`.
- `reactions.ts`: `toggle(messageId, emoji)`.
- `typing.ts`: `set(channelId)` (throttled upsert), `clear(channelId)`,
  `list(channelId)` → names of others typing within 4s.
- `invites.ts`: `create(workspaceId, channelId?)` → token; `preview(token)`
  (workspace/channel name, no auth needed); `accept(token)` → workspaceId
  (guests for channel invites); invite URL format: `<app>/invite/<token>`.
- `bots.ts` + `http.ts`: `bots.create(name, webhookUrl?)` → apiToken shown once;
  `bots.listMine`; install = add bot user to channel via channelMembers.
  HTTP: `POST /bot/message {token, channelId, text}`;
  MCP (streamable HTTP) at `/mcp` with tools `send_message`, `list_channels`,
  `read_messages` authed by `Authorization: Bearer <apiToken>`.
  Outbound: on message insert in a channel with bot members, schedule action
  POSTing `{channelId, text, author}` to each bot's webhookUrl.
- Auth in every function: `ctx.auth.getUserIdentity()`; look up user by
  `tokenIdentifier`; throw if missing. Enforce membership on every read/write.

## Web app conventions (web/)
- Raw CSS only (single `src/app.css`, CSS variables, no Tailwind/UI kits).
- React Router with `basename` `import.meta.env.BASE_URL`; routes:
  `/` (workspace picker/redirect), `/w/:workspaceId/c/:channelId`, `/invite/:token`.
- Clerk: `<ClerkProvider>` + `ConvexProviderWithClerk` (from `convex/react-clerk`).
- Layout: 44px dark workspace rail (switcher) | 240px sidebar (channels/DMs,
  unread bold + badge) | main: channel header, message list (day dividers,
  grouped consecutive messages), composer (Enter sends, Shift+Enter newline).
- Look: professional SaaS density. System font stack, 15px messages, subtle
  hover actions (react/reply/edit on hover), #5865F2-adjacent accent is BANNED —
  pick our own identity: spark orange `#E8590C` accent on near-white, dark rail
  `#1D1B26`. Rounded 6px. No lorem, no placeholder art.
- Empty states designed (channel with no messages, no workspace yet).
- Import backend API as `import { api } from "../../convex/_generated/api"`.

## Definition of done per piece
Critic drives the LIVE public URL from a fresh browser context, screenshots every
step, and compares against its knowledge of Slack/Telegram Web at 1280×800.
Functional bar: 2 tabs / 2 accounts, message round trip < 1s, typing indicator
live, unread badge correct after switching channels. A piece that ties or loses
on clarity/simplicity is NOT done — critic names the single biggest gap.
