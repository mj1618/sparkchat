# Spark Chat — mobile (Expo / React Native)

iOS/Android client for Spark Chat. Same Convex backend and Clerk auth as the
web app; same visual identity (spark orange `#E8590C`, dark rail `#1D1B26`,
cream sidebar tones) via `twrnc` (see `tailwind.config.js`).

## Run it

```sh
cd mobile
npm install --legacy-peer-deps   # clerk-expo peers vs Expo SDK 57 need this
npx expo start                   # then press i, or:
xcrun simctl openurl booted "exp://127.0.0.1:8081"   # open in Expo Go
```

`.env` ships with the dev Convex URL and the (public) Clerk publishable key:

```
EXPO_PUBLIC_CONVEX_URL=https://cheerful-elephant-965.convex.cloud
EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_…
```

Test accounts: any `*+clerk_test@example.com` email, OTP `424242`.

## Structure

- `App.tsx` — providers (Clerk + ConvexProviderWithClerk), auth gate,
  minimal state-based stack: Workspaces → Channels → Chat. Heartbeat every
  30s, `users.ensureUser` on load.
- `src/AuthScreen.tsx` — custom email-code auth (email → name if new → code),
  mirrors `web/src/AuthScreen.tsx`. No Clerk prebuilt UI.
- `src/clerkSignup.ts` — captcha bypass for the temporary Clerk dev instance
  (testing token from `<convex.site>/signup-token`), RN port of the web fix.
- `src/WorkspacesScreen.tsx` — list + create workspace.
- `src/ChannelsScreen.tsx` — sections (Channels / External chats / DMs),
  unread badges, online dots, workspace switcher in header.
- `src/ChatScreen.tsx` — paginated messages (`usePaginatedQuery`, inverted
  list), author grouping + day dividers, BOT badges, reactions (tap chip to
  toggle, long-press message for quick-react sheet), typing indicator,
  markRead on focus/new messages, images inline + file chips, composer.
- `metro.config.js` — lets Metro resolve `../convex/_generated/api` (the
  backend API is imported by relative path, read-only, same as web).

Invite-link accept is not implemented on mobile yet (join via web, then the
workspace appears here).
