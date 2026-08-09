import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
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

const convex = new ConvexReactClient(process.env.EXPO_PUBLIC_CONVEX_URL!, {
  unsavedChangesWarning: false,
});

// Clerk session token cache backed by the iOS keychain / Android keystore.
const tokenCache = {
  getToken: (key: string) => SecureStore.getItemAsync(key),
  saveToken: (key: string, value: string) => SecureStore.setItemAsync(key, value),
};

/** Simplest possible navigation: a three-level stack held in state. */
type Route =
  | { name: "workspaces" }
  | { name: "channels"; workspaceId: Id<"workspaces"> }
  | {
      name: "chat";
      workspaceId: Id<"workspaces">;
      channelId: Id<"channels">;
      /** Unread count at the moment the channel was opened (anchors the
       *  "New messages" divider). */
      initialUnread: number;
    };

function SignedInApp() {
  const ensureUser = useMutation(api.users.ensureUser);
  const heartbeat = useMutation(api.users.heartbeat);
  const [route, setRoute] = useState<Route>({ name: "workspaces" });
  const [ensured, setEnsured] = useState(false);

  // Upsert our user row once, then heartbeat every 30s (online = seen <60s).
  useEffect(() => {
    let alive = true;
    void ensureUser({}).then(() => {
      if (alive) setEnsured(true);
    });
    const interval = setInterval(() => void heartbeat({}), 30_000);
    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, [ensureUser, heartbeat]);

  if (!ensured) {
    return (
      <View style={tw`flex-1 bg-sidebar items-center justify-center`}>
        <ActivityIndicator color="#E8590C" />
      </View>
    );
  }

  switch (route.name) {
    case "workspaces":
      return (
        <WorkspacesScreen
          onOpen={(workspaceId) => setRoute({ name: "channels", workspaceId })}
        />
      );
    case "channels":
      return (
        <ChannelsScreen
          workspaceId={route.workspaceId}
          onOpenChannel={(channelId, initialUnread) =>
            setRoute({
              name: "chat",
              workspaceId: route.workspaceId,
              channelId,
              initialUnread: initialUnread ?? 0,
            })
          }
          onSelectWorkspace={(workspaceId) =>
            setRoute({ name: "channels", workspaceId })
          }
          onSwitchWorkspace={() => setRoute({ name: "workspaces" })}
        />
      );
    case "chat":
      return (
        <ChatScreen
          channelId={route.channelId}
          initialUnread={route.initialUnread}
          onBack={() =>
            setRoute({ name: "channels", workspaceId: route.workspaceId })
          }
        />
      );
  }
}

function Gate() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  if (isLoading) {
    return (
      <View style={tw`flex-1 bg-sidebar items-center justify-center`}>
        <ActivityIndicator color="#E8590C" />
      </View>
    );
  }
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
