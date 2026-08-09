import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import * as SecureStore from "expo-secure-store";
import { ClerkProvider, useAuth } from "@clerk/clerk-expo";
import { ConvexReactClient, useConvexAuth, useMutation } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import tw from "./src/theme";
import AuthScreen from "./src/AuthScreen";
import WorkspacesScreen from "./src/WorkspacesScreen";
import ChannelsScreen from "./src/ChannelsScreen";
import ChatScreen from "./src/ChatScreen";
import { WorkspaceListSkeleton } from "./src/Skeleton";

const convex = new ConvexReactClient(process.env.EXPO_PUBLIC_CONVEX_URL!, {
  unsavedChangesWarning: false,
});

// Clerk session token cache backed by the iOS keychain / Android keystore.
const tokenCache = {
  getToken: (key: string) => SecureStore.getItemAsync(key),
  saveToken: (key: string, value: string) => SecureStore.setItemAsync(key, value),
};

/** Simplest possible navigation: a three-level stack held in state.
 *  Routes carry the display name of what was tapped so the next screen's
 *  header paints instantly — queries fill in the rest. */
type Route =
  | { name: "workspaces" }
  | { name: "channels"; workspaceId: Id<"workspaces">; workspaceName?: string }
  | {
      name: "chat";
      workspaceId: Id<"workspaces">;
      workspaceName?: string;
      channelId: Id<"channels">;
      /** Header title while channels.get is still loading. */
      initialTitle?: string;
      /** Unread count at the moment the channel was opened (anchors the
       *  "New messages" divider). */
      initialUnread: number;
    };

function SignedInApp() {
  const ensureUser = useMutation(api.users.ensureUser);
  const heartbeat = useMutation(api.users.heartbeat);
  const [route, setRoute] = useState<Route>({ name: "workspaces" });

  // Upsert our user row in the background (never blocks the first paint —
  // queries like workspaces.listMine already tolerate a missing user row by
  // returning empty, and re-run reactively once the row exists), then
  // heartbeat every 30s (online = seen <60s).
  useEffect(() => {
    void ensureUser({});
    const interval = setInterval(() => void heartbeat({}), 30_000);
    return () => clearInterval(interval);
  }, [ensureUser, heartbeat]);

  switch (route.name) {
    case "workspaces":
      return (
        <WorkspacesScreen
          onOpen={(workspaceId, workspaceName) =>
            setRoute({ name: "channels", workspaceId, workspaceName })
          }
        />
      );
    case "channels":
      return (
        <ChannelsScreen
          workspaceId={route.workspaceId}
          workspaceName={route.workspaceName}
          onOpenChannel={(channelId, initialUnread, initialTitle) =>
            setRoute({
              name: "chat",
              workspaceId: route.workspaceId,
              workspaceName: route.workspaceName,
              channelId,
              initialTitle,
              initialUnread: initialUnread ?? 0,
            })
          }
          onSelectWorkspace={(workspaceId, workspaceName) =>
            setRoute({ name: "channels", workspaceId, workspaceName })
          }
          onSwitchWorkspace={() => setRoute({ name: "workspaces" })}
        />
      );
    case "chat":
      return (
        <ChatScreen
          channelId={route.channelId}
          initialTitle={route.initialTitle}
          initialUnread={route.initialUnread}
          onBack={() =>
            setRoute({
              name: "channels",
              workspaceId: route.workspaceId,
              workspaceName: route.workspaceName,
            })
          }
        />
      );
  }
}

/** Branded cold-start frame: real header + skeleton rows, painted while the
 *  Clerk session loads and the Convex socket authenticates. Replaces the
 *  old dead full-screen spinner, so the app looks alive from frame one. */
function BootSkeleton() {
  return (
    <View style={tw`flex-1 bg-sidebar`}>
      <StatusBar style="light" />
      <View style={tw`bg-rail px-5 pt-14 pb-4 flex-row items-center`}>
        <View style={tw`w-8 h-8 rounded-md bg-accent items-center justify-center mr-2.5`}>
          <Text style={tw`text-white text-[17px] font-bold`}>⚡︎</Text>
        </View>
        <Text style={tw`text-white text-[19px] font-bold`}>Spark Chat</Text>
      </View>
      <WorkspaceListSkeleton />
    </View>
  );
}

function Gate() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  if (isLoading) return <BootSkeleton />;
  return isAuthenticated ? <SignedInApp /> : <AuthScreen />;
}

export default function App() {
  return (
    <ClerkProvider
      publishableKey={process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY!}
      tokenCache={tokenCache}
    >
      <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
        {/* Default: dark icons for the cream loading/auth screens. Screens
            with a dark rail header mount their own light StatusBar. */}
        <StatusBar style="dark" />
        <Gate />
      </ConvexProviderWithClerk>
    </ClerkProvider>
  );
}
