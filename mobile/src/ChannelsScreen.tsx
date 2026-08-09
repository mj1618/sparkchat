import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  SectionList,
  Share,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import tw, { avatarColor, initials } from "./theme";
import { ChannelListSkeleton } from "./Skeleton";

/** Where invite links land — the public web app. */
const INVITE_BASE = "https://mj1618.github.io/sparkchat/invite/";

type ChannelRow = {
  _id: Id<"channels">;
  name: string;
  kind: "channel" | "private" | "external" | "dm";
  unreadCount: number;
  dmOtherUser: {
    userId: Id<"users">;
    name: string;
    isBot: boolean;
    online: boolean;
  } | null;
};

type Sheet =
  | null
  | { kind: "create-channel" }
  | { kind: "create-external" }
  | { kind: "dm-picker" }
  | { kind: "ws-switcher" };

function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <View style={tw`bg-accent rounded-full min-w-[22px] h-[22px] px-1.5 items-center justify-center`}>
      <Text style={tw`text-white text-[12px] font-bold`}>
        {count >= 99 ? "99+" : count}
      </Text>
    </View>
  );
}

function SectionAdd({ onPress, label }: { onPress: () => void; label: string }) {
  return (
    <TouchableOpacity
      style={tw`w-7 h-7 rounded-md items-center justify-center`}
      onPress={onPress}
      hitSlop={8}
      accessibilityLabel={label}
    >
      <Text style={tw`text-muted text-[18px] font-semibold`}>＋</Text>
    </TouchableOpacity>
  );
}

/** Bottom sheet scaffold shared by every modal on this screen. */
function BottomSheet({
  visible,
  onClose,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        style={tw`flex-1 bg-black/40 justify-end`}
        onPress={onClose}
        accessible={false}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Pressable
            style={tw`bg-paper rounded-t-2xl px-5 pt-4 pb-10`}
            onPress={() => {}}
            accessible={false}
          >
            {children}
          </Pressable>
        </KeyboardAvoidingView>
      </Pressable>
    </Modal>
  );
}

function SheetTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <View style={tw`mb-4`}>
      <Text style={tw`text-[18px] font-bold text-ink`}>{title}</Text>
      {!!sub && <Text style={tw`text-[13px] text-muted mt-1 leading-5`}>{sub}</Text>}
    </View>
  );
}

const inputStyle = [
  tw`border border-line rounded-lg bg-sidebar px-3.5 py-3 text-[16px] text-ink`,
  { letterSpacing: 0 },
];

export default function ChannelsScreen({
  workspaceId,
  workspaceName,
  onOpenChannel,
  onSelectWorkspace,
  onSwitchWorkspace,
}: {
  workspaceId: Id<"workspaces">;
  /** Name carried over from the tapped row — header paints instantly. */
  workspaceName?: string;
  onOpenChannel: (
    channelId: Id<"channels">,
    initialUnread?: number,
    initialTitle?: string
  ) => void;
  onSelectWorkspace: (workspaceId: Id<"workspaces">, workspaceName?: string) => void;
  onSwitchWorkspace: () => void;
}) {
  const workspace = useQuery(api.workspaces.get, { workspaceId });
  const workspaces = useQuery(api.workspaces.listMine);
  const members = useQuery(api.workspaces.members, { workspaceId });
  const me = useQuery(api.users.me);
  const channels = useQuery(api.channels.listForWorkspace, { workspaceId }) as
    | ChannelRow[]
    | undefined;

  const createChannel = useMutation(api.channels.create);
  const createInvite = useMutation(api.invites.create);
  const openDm = useMutation(api.channels.openDm);
  const createWorkspace = useMutation(api.workspaces.create);

  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState(false);

  // create-channel state
  const [chName, setChName] = useState("");
  const [chPrivate, setChPrivate] = useState(false);
  // create-external state
  const [extName, setExtName] = useState("");
  const [extCreated, setExtCreated] = useState<{
    channelId: Id<"channels">;
    link: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  // ws-switcher create state
  const [wsCreating, setWsCreating] = useState(false);
  const [wsName, setWsName] = useState("");

  const isGuest = workspace?.myRole === "guest";

  function closeSheet() {
    setSheet(null);
    setBusy(false);
    setChName("");
    setChPrivate(false);
    setExtName("");
    setExtCreated(null);
    setCopied(false);
    setWsCreating(false);
    setWsName("");
  }

  async function submitChannel() {
    const name = chName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      const id = await createChannel({
        workspaceId,
        name,
        kind: chPrivate ? "private" : "channel",
      });
      closeSheet();
      onOpenChannel(id as Id<"channels">, 0, `${chPrivate ? "🔒 " : "#"}${name}`);
    } finally {
      setBusy(false);
    }
  }

  async function submitExternal() {
    const name = extName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      const channelId = (await createChannel({
        workspaceId,
        name,
        kind: "external",
      })) as Id<"channels">;
      const token = await createInvite({ workspaceId, channelId });
      setExtCreated({ channelId, link: `${INVITE_BASE}${token}` });
    } finally {
      setBusy(false);
    }
  }

  async function shareExternalLink() {
    if (!extCreated) return;
    try {
      await Share.share({ message: extCreated.link });
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // user dismissed the share sheet — fine
    }
  }

  async function startDm(otherUserId: Id<"users">, otherName?: string) {
    if (busy) return;
    setBusy(true);
    try {
      const channelId = (await openDm({
        workspaceId,
        otherUserId,
      })) as Id<"channels">;
      closeSheet();
      onOpenChannel(channelId, 0, otherName);
    } finally {
      setBusy(false);
    }
  }

  async function submitWorkspace() {
    const name = wsName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      const { workspaceId: newId } = await createWorkspace({ name });
      closeSheet();
      onSelectWorkspace(newId, name);
    } finally {
      setBusy(false);
    }
  }

  const regular = (channels ?? []).filter(
    (c) => c.kind === "channel" || c.kind === "private"
  );
  const external = (channels ?? []).filter((c) => c.kind === "external");
  const dms = (channels ?? []).filter((c) => c.kind === "dm");

  // Show every section for regular members (creation entry points live in
  // the headers); guests only see sections that have content.
  const sections = [
    { key: "channels", title: "Channels", data: regular },
    { key: "external", title: "External chats", data: external },
    { key: "dms", title: "Direct messages", data: dms },
  ].filter((s) => !isGuest || s.data.length > 0);

  const sheetFor = (key: string): Sheet =>
    key === "channels"
      ? { kind: "create-channel" }
      : key === "external"
        ? { kind: "create-external" }
        : { kind: "dm-picker" };

  const dmTargets = (members ?? []).filter((m) => !m.isBot);

  return (
    <View style={tw`flex-1 bg-sidebar`}>
      <StatusBar style="light" />
      {/* Header: back, workspace chip (opens switcher), add */}
      <View style={tw`bg-rail px-4 pt-14 pb-4 flex-row items-center`}>
        <TouchableOpacity
          style={tw`w-9 h-9 rounded-lg bg-rail-item items-center justify-center mr-3`}
          onPress={onSwitchWorkspace}
        >
          <Text style={tw`text-white text-[18px]`}>‹</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={tw`flex-1 flex-row items-center rounded-lg py-1 pr-2`}
          onPress={() => setSheet({ kind: "ws-switcher" })}
          accessibilityLabel="workspace-switcher"
        >
          <View
            style={[
              tw`w-8 h-8 rounded-md items-center justify-center mr-2.5`,
              { backgroundColor: avatarColor(workspace?.name ?? workspaceName ?? "?") },
            ]}
          >
            <Text style={tw`text-white font-bold text-[14px]`}>
              {initials(workspace?.name ?? workspaceName ?? "?")}
            </Text>
          </View>
          <Text
            style={tw`text-white text-[18px] font-bold shrink`}
            numberOfLines={1}
          >
            {workspace?.name ?? workspaceName ?? ""}
          </Text>
          <Text style={tw`text-[#B5B1C4] text-[12px] ml-1.5`}>⌄</Text>
        </TouchableOpacity>
      </View>

      {channels === undefined ? (
        <ChannelListSkeleton />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(c) => c._id}
          contentContainerStyle={tw`pb-8`}
          stickySectionHeadersEnabled={false}
          ListEmptyComponent={
            <View style={tw`m-4 bg-paper border border-line rounded-xl p-6 items-center`}>
              <Text style={tw`text-[16px] font-semibold text-ink mb-1`}>
                Nothing here yet
              </Text>
              <Text style={tw`text-[14px] text-muted text-center`}>
                Channels you can see will show up here.
              </Text>
            </View>
          }
          renderSectionHeader={({ section }) => (
            <View style={tw`flex-row items-center px-5 pt-5 pb-0.5`}>
              <Text style={tw`flex-1 text-[12px] font-semibold text-muted uppercase tracking-wide`}>
                {section.title}
              </Text>
              {!isGuest && (
                <SectionAdd
                  label={`add-${section.key}`}
                  onPress={() => setSheet(sheetFor(section.key))}
                />
              )}
            </View>
          )}
          renderSectionFooter={({ section }) =>
            section.data.length === 0 && !isGuest ? (
              <TouchableOpacity
                style={tw`flex-row items-center px-5 py-2`}
                onPress={() => setSheet(sheetFor(section.key))}
              >
                <Text style={tw`w-7 mr-2.5 text-center text-[16px] text-faint`}>＋</Text>
                <Text style={tw`text-[15px] text-muted`}>
                  {section.key === "channels"
                    ? "Add a channel"
                    : section.key === "external"
                      ? "Chat with a client"
                      : "Start a conversation"}
                </Text>
              </TouchableOpacity>
            ) : null
          }
          renderItem={({ item }) => {
            const unread = item.unreadCount > 0;
            const label =
              item.kind === "dm" ? (item.dmOtherUser?.name ?? "Direct message") : item.name;
            const title =
              item.kind === "dm"
                ? label
                : `${item.kind === "private" ? "🔒 " : item.kind === "external" ? "⇄ " : "#"}${item.name}`;
            return (
              <Pressable
                style={({ pressed }) => [
                  tw`flex-row items-center px-5 py-2.5 ${unread ? "bg-paper" : ""}`,
                  pressed && tw`bg-hoverbg`,
                ]}
                onPress={() => onOpenChannel(item._id, item.unreadCount, title)}
              >
                {item.kind === "dm" ? (
                  <View style={tw`w-7 items-center mr-2.5`}>
                    <View
                      style={[
                        tw`w-7 h-7 rounded-md items-center justify-center`,
                        { backgroundColor: avatarColor(label) },
                      ]}
                    >
                      <Text style={tw`text-white text-[11px] font-bold`}>
                        {initials(label)}
                      </Text>
                    </View>
                    {item.dmOtherUser?.online && (
                      <View style={tw`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-green border-2 border-sidebar`} />
                    )}
                  </View>
                ) : (
                  <Text style={tw`w-7 mr-2.5 text-center text-[16px] ${unread ? "text-ink" : "text-faint"}`}>
                    {item.kind === "private" ? "🔒" : item.kind === "external" ? "⇄" : "#"}
                  </Text>
                )}
                <Text
                  style={tw`flex-1 text-[16px] ${unread ? "font-bold text-ink" : "text-ink-2"}`}
                  numberOfLines={1}
                >
                  {label}
                  {item.dmOtherUser?.isBot ? "  ·  BOT" : ""}
                </Text>
                <UnreadBadge count={item.unreadCount} />
              </Pressable>
            );
          }}
        />
      )}

      {/* ---- Create channel ---- */}
      <BottomSheet visible={sheet?.kind === "create-channel"} onClose={closeSheet}>
        <SheetTitle
          title="Create a channel"
          sub="Channels are where your team talks about a topic — a project, a team, or anything else."
        />
        <View style={tw`flex-row items-center border border-line rounded-lg bg-sidebar px-3.5`}>
          <Text style={tw`text-[16px] text-faint mr-1`}>#</Text>
          <TextInput
            style={[tw`flex-1 py-3 text-[16px] text-ink`, { letterSpacing: 0 }]}
            placeholder="e.g. marketing"
            placeholderTextColor="#A7A399"
            autoFocus
            autoCapitalize="none"
            maxLength={40}
            value={chName}
            onChangeText={setChName}
            onSubmitEditing={() => void submitChannel()}
            returnKeyType="go"
          />
        </View>
        <View style={tw`flex-row items-center justify-between mt-4`}>
          <View style={tw`flex-1 pr-3`}>
            <Text style={tw`text-[15px] font-semibold text-ink`}>Make private</Text>
            <Text style={tw`text-[13px] text-muted`}>
              Only invited people can see it
            </Text>
          </View>
          <Switch
            value={chPrivate}
            onValueChange={setChPrivate}
            trackColor={{ true: "#E8590C" }}
          />
        </View>
        <TouchableOpacity
          style={tw`bg-accent rounded-lg py-3.5 items-center mt-5 ${
            !chName.trim() || busy ? "opacity-50" : ""
          }`}
          onPress={() => void submitChannel()}
          disabled={!chName.trim() || busy}
        >
          <Text style={tw`text-white font-semibold text-[16px]`}>
            {busy ? "Creating…" : "Create channel"}
          </Text>
        </TouchableOpacity>
      </BottomSheet>

      {/* ---- New external chat (two-step, mirrors web) ---- */}
      <BottomSheet visible={sheet?.kind === "create-external"} onClose={closeSheet}>
        {extCreated ? (
          <>
            <SheetTitle
              title="Your external chat is ready"
              sub="Send this link to your client. Anyone with it joins this chat only — they won't see the rest of your workspace."
            />
            <View style={tw`border border-line rounded-lg bg-sidebar px-3.5 py-3`}>
              <Text style={tw`text-[13px] text-ink-2`} selectable numberOfLines={2}>
                {extCreated.link}
              </Text>
            </View>
            <TouchableOpacity
              style={tw`border border-line rounded-lg py-3 items-center mt-3`}
              onPress={() => void shareExternalLink()}
            >
              <Text style={tw`text-ink-2 font-semibold text-[15px]`}>
                {copied ? "Shared ✓" : "Share link"}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={tw`bg-accent rounded-lg py-3.5 items-center mt-3`}
              onPress={() => {
                const id = extCreated.channelId;
                closeSheet();
                onOpenChannel(id, 0);
              }}
            >
              <Text style={tw`text-white font-semibold text-[16px]`}>Open the chat</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <SheetTitle
              title="New external chat"
              sub="A shared chat for people outside your team — a client, a contractor, a partner. They'll see only this chat, never your other channels."
            />
            <View style={tw`flex-row items-center border border-line rounded-lg bg-sidebar px-3.5`}>
              <Text style={tw`text-[16px] text-faint mr-1.5`}>⇄</Text>
              <TextInput
                style={[tw`flex-1 py-3 text-[16px] text-ink`, { letterSpacing: 0 }]}
                placeholder="e.g. hendersons-renovation"
                placeholderTextColor="#A7A399"
                autoFocus
                autoCapitalize="none"
                maxLength={40}
                value={extName}
                onChangeText={setExtName}
                onSubmitEditing={() => void submitExternal()}
                returnKeyType="go"
              />
            </View>
            <TouchableOpacity
              style={tw`bg-accent rounded-lg py-3.5 items-center mt-5 ${
                !extName.trim() || busy ? "opacity-50" : ""
              }`}
              onPress={() => void submitExternal()}
              disabled={!extName.trim() || busy}
            >
              <Text style={tw`text-white font-semibold text-[16px]`}>
                {busy ? "Creating…" : "Create & get share link"}
              </Text>
            </TouchableOpacity>
          </>
        )}
      </BottomSheet>

      {/* ---- DM member picker ---- */}
      <BottomSheet visible={sheet?.kind === "dm-picker"} onClose={closeSheet}>
        <SheetTitle title="New direct message" sub="Everyone in this workspace." />
        <ScrollView style={tw`max-h-96`} keyboardShouldPersistTaps="handled">
          {members === undefined ? (
            <ActivityIndicator color="#E8590C" style={tw`my-6`} />
          ) : (
            dmTargets.map((m) => {
              const isMe = me != null && m.userId === me._id;
              return (
                <TouchableOpacity
                  key={m.userId}
                  style={tw`flex-row items-center py-2.5`}
                  onPress={() => void startDm(m.userId, m.name)}
                  disabled={busy}
                >
                  <View style={tw`mr-3`}>
                    <View
                      style={[
                        tw`w-9 h-9 rounded-md items-center justify-center`,
                        { backgroundColor: avatarColor(m.name) },
                      ]}
                    >
                      <Text style={tw`text-white text-[13px] font-bold`}>
                        {initials(m.name)}
                      </Text>
                    </View>
                    {m.online && (
                      <View style={tw`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-green border-2 border-paper`} />
                    )}
                  </View>
                  <View style={tw`flex-1`}>
                    <Text style={tw`text-[16px] text-ink`}>
                      {m.name}
                      {isMe ? <Text style={tw`text-muted`}>  (you)</Text> : null}
                    </Text>
                    <Text style={tw`text-[12px] text-muted`}>
                      {m.online ? "Active now" : "Away"}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })
          )}
        </ScrollView>
      </BottomSheet>

      {/* ---- Workspace switcher ---- */}
      <BottomSheet visible={sheet?.kind === "ws-switcher"} onClose={closeSheet}>
        <SheetTitle title="Workspaces" />
        <ScrollView style={tw`max-h-96`} keyboardShouldPersistTaps="handled">
          {(workspaces ?? []).map((w) => {
            const active = w._id === workspaceId;
            return (
              <TouchableOpacity
                key={w._id}
                style={tw`flex-row items-center py-2.5`}
                onPress={() => {
                  closeSheet();
                  if (!active) onSelectWorkspace(w._id, w.name);
                }}
              >
                <View
                  style={[
                    tw`w-9 h-9 rounded-lg items-center justify-center mr-3`,
                    { backgroundColor: avatarColor(w.name) },
                  ]}
                >
                  <Text style={tw`text-white text-[13px] font-bold`}>
                    {initials(w.name)}
                  </Text>
                </View>
                <View style={tw`flex-1`}>
                  <Text style={tw`text-[16px] ${active ? "font-bold" : ""} text-ink`}>
                    {w.name}
                  </Text>
                  <Text style={tw`text-[12px] text-muted capitalize`}>{w.role}</Text>
                </View>
                {active && <Text style={tw`text-accent text-[17px] font-bold`}>✓</Text>}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        {wsCreating ? (
          <View style={tw`mt-3`}>
            <TextInput
              style={inputStyle}
              placeholder="Workspace name"
              placeholderTextColor="#A7A399"
              autoFocus
              value={wsName}
              onChangeText={setWsName}
              onSubmitEditing={() => void submitWorkspace()}
              returnKeyType="go"
            />
            <TouchableOpacity
              style={tw`bg-accent rounded-lg py-3 items-center mt-3 ${
                !wsName.trim() || busy ? "opacity-50" : ""
              }`}
              onPress={() => void submitWorkspace()}
              disabled={!wsName.trim() || busy}
            >
              <Text style={tw`text-white font-semibold text-[15px]`}>
                {busy ? "Creating…" : "Create workspace"}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            style={tw`border border-line border-dashed rounded-lg py-3 items-center mt-3`}
            onPress={() => setWsCreating(true)}
          >
            <Text style={tw`text-accent font-semibold text-[15px]`}>
              + Create a workspace
            </Text>
          </TouchableOpacity>
        )}
      </BottomSheet>
    </View>
  );
}
