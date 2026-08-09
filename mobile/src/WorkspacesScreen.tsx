import { useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { useMutation, useQuery } from "convex/react";
import { useClerk } from "@clerk/clerk-expo";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import tw, { avatarColor, initials } from "./theme";
import { WorkspaceListSkeleton } from "./Skeleton";

export default function WorkspacesScreen({
  onOpen,
}: {
  onOpen: (workspaceId: Id<"workspaces">, workspaceName?: string) => void;
}) {
  const { signOut } = useClerk();
  const workspaces = useQuery(api.workspaces.listMine);
  const me = useQuery(api.users.me);
  const createWorkspace = useMutation(api.workspaces.create);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function create() {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const { workspaceId } = await createWorkspace({ name: trimmed });
      setName("");
      setCreating(false);
      onOpen(workspaceId, trimmed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={tw`flex-1 bg-sidebar`}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <StatusBar style="light" />
      {/* Header */}
      <View
        style={tw`bg-rail px-5 pt-14 pb-4 flex-row items-center justify-between`}
      >
        <View style={tw`flex-row items-center`}>
          <View
            style={tw`w-8 h-8 rounded-md bg-accent items-center justify-center mr-2.5`}
          >
            <Text style={tw`text-white text-[17px] font-bold`}>⚡︎</Text>
          </View>
          <Text style={tw`text-white text-[19px] font-bold`}>Spark Chat</Text>
        </View>
        <TouchableOpacity onPress={() => void signOut()}>
          <Text style={tw`text-[#B5B1C4] text-[13px]`}>Sign out</Text>
        </TouchableOpacity>
      </View>

      {workspaces === undefined ? (
        <WorkspaceListSkeleton />
      ) : (
        <FlatList
          data={workspaces}
          keyExtractor={(w) => w._id}
          contentContainerStyle={tw`p-4 pb-8`}
          ListHeaderComponent={
            <Text style={tw`text-[13px] font-semibold text-muted uppercase tracking-wide mb-3 mt-2`}>
              {me?.name ? `${me.name}'s workspaces` : "Your workspaces"}
            </Text>
          }
          ListEmptyComponent={
            <View style={tw`bg-paper border border-line rounded-xl p-6 items-center`}>
              <Text style={tw`text-[16px] font-semibold text-ink mb-1`}>
                No workspaces yet
              </Text>
              <Text style={tw`text-[14px] text-muted text-center`}>
                Create one below, or open an invite link from a teammate.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              // Pressed state renders on touch-down (no waiting on anything),
              // and navigation is optimistic — the channels screen paints a
              // skeleton while its queries load.
              style={({ pressed }) => [
                tw`bg-paper border border-line rounded-xl px-4 py-3.5 mb-2.5 flex-row items-center`,
                pressed && tw`bg-hoverbg border-faint`,
              ]}
              onPress={() => onOpen(item._id, item.name)}
            >
              <View
                style={[
                  tw`w-10 h-10 rounded-lg items-center justify-center mr-3`,
                  { backgroundColor: avatarColor(item.name) },
                ]}
              >
                <Text style={tw`text-white font-bold text-[16px]`}>
                  {initials(item.name)}
                </Text>
              </View>
              <View style={tw`flex-1`}>
                <Text style={tw`text-[16px] font-semibold text-ink`}>
                  {item.name}
                </Text>
                <Text style={tw`text-[13px] text-muted capitalize`}>
                  {item.role}
                </Text>
              </View>
              <Text style={tw`text-faint text-[20px]`}>›</Text>
            </Pressable>
          )}
          ListFooterComponent={
            creating ? (
              <View style={tw`bg-paper border border-line rounded-xl p-4 mt-2`}>
                <Text style={tw`text-[13px] font-semibold text-ink-2 mb-1.5`}>
                  Workspace name
                </Text>
                <TextInput
                  // Explicit letterSpacing: Fabric recycles native TextInputs,
                  // so without it this field can inherit the OTP input's wide
                  // tracking and render a stretched placeholder.
                  style={[
                    tw`border border-line rounded-md bg-paper px-3.5 py-3 text-[16px] text-ink`,
                    { letterSpacing: 0 },
                  ]}
                  placeholder="e.g. Blue Door Bakery"
                  placeholderTextColor="#A7A399"
                  value={name}
                  onChangeText={setName}
                  onSubmitEditing={() => void create()}
                  returnKeyType="go"
                  autoFocus
                />
                <View style={tw`flex-row mt-3`}>
                  <TouchableOpacity
                    style={tw`bg-accent rounded-md py-2.5 px-5 mr-2 ${busy ? "opacity-60" : ""}`}
                    onPress={() => void create()}
                    disabled={busy}
                  >
                    <Text style={tw`text-white font-semibold`}>
                      {busy ? "Creating…" : "Create"}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={tw`py-2.5 px-4`}
                    onPress={() => setCreating(false)}
                  >
                    <Text style={tw`text-muted`}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={tw`border border-line border-dashed rounded-xl px-4 py-3.5 mt-2 items-center`}
                onPress={() => setCreating(true)}
              >
                <Text style={tw`text-accent font-semibold text-[15px]`}>
                  + Create a workspace
                </Text>
              </TouchableOpacity>
            )
          }
        />
      )}
    </KeyboardAvoidingView>
  );
}
