import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import * as Clipboard from "expo-clipboard";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { uploadAsync } from "expo-file-system/legacy";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import tw, { avatarColor, initials } from "./theme";
import { EMOJI, QUICK_REACTIONS, searchEmoji } from "./emoji";
import { MessageListSkeleton } from "./Skeleton";

type Reaction = { emoji: string; count: number; mine: boolean; users: string[] };
type Message = {
  _id: Id<"messages">;
  _creationTime: number;
  author: { name: string; imageUrl?: string; isBot: boolean };
  authorId: Id<"users">;
  text: string;
  deleted: boolean;
  reactions: Reaction[];
  editedAt?: number;
  system: boolean;
  mine: boolean;
  fileName?: string;
  fileType?: string;
  fileUrl?: string | null;
};

const GROUP_WINDOW_MS = 5 * 60 * 1000;

function sameDay(a: number, b: number) {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

function dayLabel(t: number): string {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (t >= today) return "Today";
  if (t >= today - 86_400_000) return "Yesterday";
  return new Date(t).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

/** "9:16 PM" — matches web's shortTime output exactly. Formatted by hand
 *  because Hermes' locale data renders lowercase "pm" on some devices. */
function timeLabel(t: number): string {
  const d = new Date(t);
  const h = d.getHours() % 12 || 12;
  return `${h}:${String(d.getMinutes()).padStart(2, "0")} ${
    d.getHours() < 12 ? "AM" : "PM"
  }`;
}

function formatBytes(n?: number): string {
  if (n === undefined) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function lastSeenLabel(lastSeenAt: number | undefined): string {
  if (!lastSeenAt) return "Away";
  const mins = Math.floor((Date.now() - lastSeenAt) / 60_000);
  if (mins < 1) return "Active now";
  if (mins < 60) return `Last seen ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Last seen ${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `Last seen ${days}d ago`;
}

/** Pending composer attachment (uploads in the background on pick). */
type Pending = {
  uri: string;
  name: string;
  type: string;
  size?: number;
  isImage: boolean;
  status: "uploading" | "ready" | "error";
};

export default function ChatScreen({
  channelId,
  initialTitle,
  initialUnread = 0,
  onBack,
}: {
  channelId: Id<"channels">;
  /** Title carried from the tapped row so the header paints instantly. */
  initialTitle?: string;
  initialUnread?: number;
  onBack: () => void;
}) {
  const channel = useQuery(api.channels.get, { channelId });
  const typingNames = useQuery(api.typing.list, { channelId });
  const { results, status, loadMore } = usePaginatedQuery(
    api.messages.list,
    { channelId },
    { initialNumItems: 40 }
  );
  const send = useMutation(api.messages.send);
  const editMessage = useMutation(api.messages.edit);
  const removeMessage = useMutation(api.messages.remove);
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);
  const markRead = useMutation(api.channels.markRead);
  const toggleReaction = useMutation(api.reactions.toggle);
  const setTyping = useMutation(api.typing.set);
  const clearTyping = useMutation(api.typing.clear);

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState<Message | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [menuTarget, setMenuTarget] = useState<Message | null>(null);
  const [pickerTarget, setPickerTarget] = useState<Message | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const [revealedTimeId, setRevealedTimeId] = useState<string | null>(null);
  const lastTypingSent = useRef(0);
  const listRef = useRef<FlatList<Message>>(null);
  const inputRef = useRef<TextInput>(null);
  // Upload starts the moment a file is picked; send awaits it, so nothing
  // typed is ever dropped (mirrors the web composer).
  const uploadRef = useRef<Promise<Id<"_storage">> | null>(null);

  const messages = (results ?? []) as Message[];
  const newestId = messages[0]?._id;

  // DM presence for the header ("Active now" / "Last seen …").
  const isDm = channel?.kind === "dm";
  const wsMembers = useQuery(
    api.workspaces.members,
    isDm && channel ? { workspaceId: channel.workspaceId } : "skip"
  );
  const dmPeer =
    isDm && channel?.dmOtherUser
      ? wsMembers?.find((m) => m.userId === channel.dmOtherUser!.userId)
      : undefined;
  const dmPresence = isDm
    ? (dmPeer?.online ?? channel?.dmOtherUser?.online)
      ? "Active now"
      : lastSeenLabel(dmPeer?.lastSeenAt)
    : null;

  // Mark read on open and whenever the newest message changes (screen focused).
  useEffect(() => {
    void markRead({ channelId });
  }, [channelId, newestId, markRead]);

  // Clear my typing indicator when leaving the channel.
  useEffect(() => {
    return () => {
      void clearTyping({ channelId });
    };
  }, [channelId, clearTyping]);

  // ---- "New messages" divider: anchor to the first unread, computed ONCE
  // from the unread count captured before markRead ran. messages.list skips
  // thread replies, and the badge skips mine/deleted, so counting mine/
  // deleted-free rows from the newest end reproduces the badge exactly.
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const anchorDone = useRef(false);
  useEffect(() => {
    if (anchorDone.current || status === "LoadingFirstPage") return;
    anchorDone.current = true;
    if (initialUnread <= 0 || messages.length === 0) return;
    let count = 0;
    let idx = -1;
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m.mine || m.deleted) continue;
      count++;
      idx = i;
      if (count >= initialUnread) break;
    }
    if (idx < 0) return;
    setAnchorId(messages[idx]._id);
    // Start scrolled to the divider (inverted list: higher viewPosition is
    // closer to the top of the screen).
    setTimeout(() => {
      listRef.current?.scrollToIndex({
        index: idx,
        animated: false,
        viewPosition: 0.8,
      });
    }, 80);
  }, [status, initialUnread, messages]);

  // ---- Grouping: a message joins the group when the author matches AND it
  // is within 5 min of the GROUP START (not merely the previous message).
  const groupedById = useMemo(() => {
    const map = new Map<string, boolean>();
    let groupAuthor: string | null = null;
    let groupStart = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      const older = messages[i + 1];
      const newDay = !older || !sameDay(older._creationTime, m._creationTime);
      const canGroup =
        !newDay &&
        !!older &&
        !older.system &&
        !m.system &&
        groupAuthor === m.authorId &&
        m._creationTime - groupStart < GROUP_WINDOW_MS;
      map.set(m._id, canGroup);
      if (!canGroup) {
        groupAuthor = m.system ? null : m.authorId;
        groupStart = m._creationTime;
      }
    }
    return map;
  }, [messages]);

  const onChangeDraft = useCallback(
    (text: string) => {
      setDraft(text);
      const now = Date.now();
      if (text.trim() && now - lastTypingSent.current > 2000) {
        lastTypingSent.current = now;
        void setTyping({ channelId });
      }
    },
    [channelId, setTyping]
  );

  // ---- Attachments ----------------------------------------------------

  function clearPending() {
    uploadRef.current = null;
    setPending(null);
  }

  /** Kick off the upload immediately (files.generateUploadUrl → POST). */
  function startUpload(p: Omit<Pending, "status">) {
    setPending({ ...p, status: "uploading" });
    const promise = (async () => {
      const url = await generateUploadUrl();
      const res = await uploadAsync(url, p.uri, {
        httpMethod: "POST",
        headers: { "Content-Type": p.type },
      });
      if (res.status < 200 || res.status >= 300)
        throw new Error(`Upload failed (${res.status})`);
      return (JSON.parse(res.body) as { storageId: Id<"_storage"> }).storageId;
    })();
    uploadRef.current = promise;
    promise
      .then(() => {
        setPending((cur) =>
          cur && cur.uri === p.uri ? { ...cur, status: "ready" } : cur
        );
      })
      .catch(() => {
        setPending((cur) =>
          cur && cur.uri === p.uri ? { ...cur, status: "error" } : cur
        );
      });
  }

  /** The source sheet (RN Modal) must fully dismiss before iOS will present
   *  the picker view controller — presenting during dismissal is a silent
   *  no-op. */
  const sheetGone = () => new Promise((r) => setTimeout(r, 500));

  async function pickPhoto() {
    setAttachOpen(false);
    await sheetGone();
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.85,
    });
    if (res.canceled || res.assets.length === 0) return;
    const a = res.assets[0];
    startUpload({
      uri: a.uri,
      name: a.fileName ?? "photo.jpg",
      type: a.mimeType ?? "image/jpeg",
      size: a.fileSize ?? undefined,
      isImage: true,
    });
    setTimeout(() => inputRef.current?.focus(), 350); // caption goes right here
  }

  async function pickFile() {
    setAttachOpen(false);
    await sheetGone();
    const res = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (res.canceled || res.assets.length === 0) return;
    const a = res.assets[0];
    const type = a.mimeType ?? "application/octet-stream";
    startUpload({
      uri: a.uri,
      name: a.name,
      type,
      size: a.size ?? undefined,
      isImage: type.startsWith("image/"),
    });
    setTimeout(() => inputRef.current?.focus(), 350);
  }

  // ---- Long-press message actions --------------------------------------

  async function copyMessage(m: Message) {
    setMenuTarget(null);
    await Clipboard.setStringAsync(m.text);
  }

  /** No thread UI on mobile (yet) — reply quotes the original instead. */
  function replyQuote(m: Message) {
    setMenuTarget(null);
    setEditing(null);
    const quoted = (m.text || m.fileName || "")
      .split("\n")
      .map((l) => `> ${l}`)
      .join("\n");
    setDraft(`${quoted}\n`);
    setTimeout(() => inputRef.current?.focus(), 350);
  }

  function startEdit(m: Message) {
    setMenuTarget(null);
    clearPending();
    setEditing(m);
    setDraft(m.text);
    setTimeout(() => inputRef.current?.focus(), 350);
  }

  function cancelEdit() {
    setEditing(null);
    setDraft("");
  }

  function confirmDelete(m: Message) {
    setMenuTarget(null);
    Alert.alert("Delete message?", "This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => void removeMessage({ messageId: m._id }),
      },
    ]);
  }

  // ---- Send / save ------------------------------------------------------

  async function submit() {
    if (sending) return;
    const text = draft.trim();

    if (editing) {
      if (!text) return;
      setSending(true);
      try {
        if (text !== editing.text)
          await editMessage({ messageId: editing._id, text });
        setEditing(null);
        setDraft("");
      } catch {
        // keep the draft so nothing is lost
      } finally {
        setSending(false);
      }
      return;
    }

    const att = pending;
    if (!text && !att) return;
    if (att && att.status === "error") return; // remove the chip first
    setDraft("");
    lastTypingSent.current = 0;
    setSending(true);
    try {
      let fileId: Id<"_storage"> | undefined;
      if (att && uploadRef.current) {
        // Still uploading? Wait — caption and file go out as ONE message.
        fileId = await uploadRef.current;
      }
      await send({
        channelId,
        text,
        fileId,
        fileName: att?.name,
        fileType: att?.type,
        fileSize: att?.size,
      });
      clearPending();
    } catch {
      setDraft(text); // restore on failure
      setPending((p) =>
        p && p.status === "uploading" ? { ...p, status: "error" } : p
      );
    } finally {
      setSending(false);
    }
  }

  function react(message: Message, emoji: string) {
    setMenuTarget(null);
    setPickerTarget(null);
    setPickerQuery("");
    void toggleReaction({ messageId: message._id, emoji });
  }

  const title =
    channel == null
      ? (initialTitle ?? "")
      : channel.kind === "dm"
        ? (channel.dmOtherUser?.name ?? "Direct message")
        : `${channel.kind === "private" ? "🔒 " : channel.kind === "external" ? "⇄ " : "#"}${channel.name}`;

  const filteredEmoji = pickerQuery.trim() ? searchEmoji(pickerQuery) : EMOJI;

  const canSend = editing
    ? !!draft.trim()
    : !!draft.trim() || (pending !== null && pending.status !== "error");

  function renderItem({ item, index }: { item: Message; index: number }) {
    // List is inverted: index+1 is the OLDER neighbor.
    const older = messages[index + 1];
    const isNewDay = !older || !sameDay(older._creationTime, item._creationTime);
    const grouped = groupedById.get(item._id) ?? false;
    const isFirstUnread = anchorId !== null && item._id === anchorId;

    if (item.system) {
      return (
        <View>
          {isNewDay && <DayDivider t={item._creationTime} />}
          {isFirstUnread && <NewMessagesDivider />}
          <Text style={tw`text-center text-[13px] text-muted py-1.5 px-4`}>
            {item.text}
          </Text>
        </View>
      );
    }

    const isImage = item.fileType?.startsWith("image/") && item.fileUrl;
    const timeRevealed = revealedTimeId === item._id;

    return (
      <View>
        {isNewDay && <DayDivider t={item._creationTime} />}
        {isFirstUnread && <NewMessagesDivider />}
        <Pressable
          accessible={false}
          onPress={() =>
            grouped &&
            setRevealedTimeId((cur) => (cur === item._id ? null : item._id))
          }
          onLongPress={() => !item.deleted && setMenuTarget(item)}
          style={({ pressed }) => [
            tw`px-4 ${grouped ? "py-0.5" : "pt-2.5 pb-0.5"}`,
            pressed && tw`bg-hoverbg`,
          ]}
        >
          <View style={tw`flex-row`}>
            {grouped ? (
              <View style={tw`w-9 mr-2.5`} />
            ) : item.author.imageUrl ? (
              <Image
                source={{ uri: item.author.imageUrl }}
                style={tw`w-9 h-9 rounded-md mr-2.5 mt-0.5`}
              />
            ) : (
              <View
                style={[
                  tw`w-9 h-9 rounded-md items-center justify-center mr-2.5 mt-0.5`,
                  { backgroundColor: avatarColor(item.author.name) },
                ]}
              >
                <Text style={tw`text-white font-bold text-[14px]`}>
                  {initials(item.author.name)}
                </Text>
              </View>
            )}
            <View style={tw`flex-1`}>
              {!grouped && (
                <View style={tw`flex-row items-center mb-0.5`}>
                  <Text style={tw`font-bold text-[15px] text-ink mr-1.5`}>
                    {item.author.name}
                  </Text>
                  {item.author.isBot && (
                    <View style={tw`bg-accent-soft rounded px-1 py-px mr-1.5`}>
                      <Text style={tw`text-[10px] font-bold text-accent`}>BOT</Text>
                    </View>
                  )}
                  <Text style={tw`text-[12px] text-faint`}>
                    {timeLabel(item._creationTime)}
                  </Text>
                </View>
              )}
              {item.deleted ? (
                <Text style={tw`text-[15px] text-faint italic`}>
                  This message was deleted
                </Text>
              ) : (
                <>
                  {!!item.text && (
                    <Text style={tw`text-[15px] text-ink leading-5`}>
                      {item.text}
                      {item.editedAt !== undefined && (
                        <Text style={tw`text-[12px] text-faint`}> (edited)</Text>
                      )}
                    </Text>
                  )}
                  {isImage ? (
                    <Image
                      source={{ uri: item.fileUrl! }}
                      style={tw`w-60 h-44 rounded-lg mt-1.5 bg-line-soft`}
                      resizeMode="cover"
                    />
                  ) : item.fileName ? (
                    <View style={tw`flex-row items-center bg-paper border border-line rounded-lg px-3 py-2 mt-1.5 self-start`}>
                      <Text style={tw`text-[16px] mr-2`}>📄</Text>
                      <Text style={tw`text-[14px] text-ink-2 max-w-[220px]`} numberOfLines={1}>
                        {item.fileName}
                      </Text>
                    </View>
                  ) : null}
                  {item.reactions.length > 0 && (
                    <View style={tw`flex-row flex-wrap mt-1.5 items-center`}>
                      {item.reactions.map((r) => (
                        <TouchableOpacity
                          key={r.emoji}
                          style={tw`flex-row items-center rounded-full min-h-[32px] px-2.5 mr-1.5 mb-1.5 border ${
                            r.mine
                              ? "bg-accent-softer border-accent"
                              : "bg-paper border-line"
                          }`}
                          onPress={() => react(item, r.emoji)}
                        >
                          <Text style={tw`text-[15px] mr-1`}>{r.emoji}</Text>
                          <Text
                            style={tw`text-[13px] font-semibold ${
                              r.mine ? "text-accent" : "text-muted"
                            }`}
                          >
                            {r.count}
                          </Text>
                        </TouchableOpacity>
                      ))}
                      {/* Always-present add-reaction chip */}
                      <TouchableOpacity
                        style={tw`rounded-full min-h-[32px] min-w-[40px] px-2.5 mb-1.5 border border-line bg-paper items-center justify-center`}
                        onPress={() => setPickerTarget(item)}
                        accessibilityLabel="Add reaction"
                      >
                        <Text style={tw`text-[15px] text-muted font-semibold`}>＋</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </>
              )}
            </View>
            {/* Tap-to-reveal timestamp for grouped rows: subtle right-gutter
                stamp in the exact web format ("9:16 PM"). */}
            {grouped && timeRevealed && (
              <Text style={tw`text-[11px] text-faint ml-2 mt-1`}>
                {timeLabel(item._creationTime)}
              </Text>
            )}
          </View>
        </Pressable>
      </View>
    );
  }

  const menuIsOwnText = menuTarget?.mine && !!menuTarget.text;

  return (
    <KeyboardAvoidingView
      style={tw`flex-1 bg-sidebar`}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      {/* Light status bar over the dark rail header; flips to dark while a
          full-screen light sheet (emoji picker) is up. */}
      <StatusBar style={pickerTarget ? "dark" : "light"} />

      {/* Header */}
      <View style={tw`bg-rail px-4 pt-14 pb-3.5 flex-row items-center`}>
        <TouchableOpacity
          style={tw`w-9 h-9 rounded-lg bg-rail-item items-center justify-center mr-3`}
          onPress={onBack}
        >
          <Text style={tw`text-white text-[18px]`}>‹</Text>
        </TouchableOpacity>
        <View style={tw`flex-1`}>
          <Text style={tw`text-white text-[17px] font-bold`} numberOfLines={1}>
            {title}
          </Text>
          {isDm && dmPresence ? (
            <View style={tw`flex-row items-center`}>
              <View
                style={tw`w-2 h-2 rounded-full mr-1.5 ${
                  dmPresence === "Active now" ? "bg-green" : "bg-[#5A5666]"
                }`}
              />
              <Text style={tw`text-[#B5B1C4] text-[12px]`} numberOfLines={1}>
                {dmPresence}
              </Text>
            </View>
          ) : channel?.topic ? (
            <Text style={tw`text-[#B5B1C4] text-[12px]`} numberOfLines={1}>
              {channel.topic}
            </Text>
          ) : null}
        </View>
      </View>

      {/* Messages (inverted: newest at the bottom of the screen) */}
      {status === "LoadingFirstPage" ? (
        <MessageListSkeleton />
      ) : messages.length === 0 ? (
        <View style={tw`flex-1 items-center justify-center px-8`}>
          <Text style={tw`text-[28px] mb-2`}>👋</Text>
          <Text style={tw`text-[17px] font-bold text-ink mb-1`}>
            This is the start of {title}
          </Text>
          <Text style={tw`text-[14px] text-muted text-center`}>
            Say something to get the conversation going.
          </Text>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          inverted
          data={messages}
          keyExtractor={(m) => m._id}
          renderItem={renderItem}
          contentContainerStyle={tw`pb-3 pt-2`}
          onEndReached={() => {
            if (status === "CanLoadMore") loadMore(40);
          }}
          onEndReachedThreshold={0.4}
          onScrollToIndexFailed={(info) => {
            listRef.current?.scrollToOffset({
              offset: info.averageItemLength * info.index,
              animated: false,
            });
            setTimeout(() => {
              listRef.current?.scrollToIndex({
                index: info.index,
                animated: false,
                viewPosition: 0.8,
              });
            }, 150);
          }}
          ListFooterComponent={
            status === "LoadingMore" ? (
              <ActivityIndicator color="#E8590C" style={tw`my-3`} />
            ) : null
          }
        />
      )}

      {/* Typing indicator */}
      <View style={tw`h-5 px-4 justify-center`}>
        {typingNames && typingNames.length > 0 && (
          <Text style={tw`text-[12px] text-muted italic`}>
            {typingNames.join(", ")}{" "}
            {typingNames.length === 1 ? "is" : "are"} typing…
          </Text>
        )}
      </View>

      {/* Composer */}
      <View style={tw`border-t border-line bg-paper`}>
        {editing && (
          <View style={tw`flex-row items-center px-4 pt-2.5`}>
            <Text style={tw`flex-1 text-[12px] font-bold text-accent`}>
              ✎ Editing message
            </Text>
            <TouchableOpacity onPress={cancelEdit} hitSlop={10} accessibilityLabel="Cancel edit">
              <Text style={tw`text-[15px] text-muted font-semibold`}>✕</Text>
            </TouchableOpacity>
          </View>
        )}
        {pending && !editing && (
          <View style={tw`flex-row items-center mx-3 mt-2.5 px-2.5 py-2 bg-sidebar border border-line rounded-lg`}>
            {pending.isImage ? (
              <Image
                source={{ uri: pending.uri }}
                style={tw`w-10 h-10 rounded-md mr-2.5 bg-line-soft`}
              />
            ) : (
              <Text style={tw`text-[20px] mr-2.5`}>📄</Text>
            )}
            <View style={tw`flex-1 mr-2`}>
              <Text numberOfLines={1} style={tw`text-[13px] font-semibold text-ink`}>
                {pending.name}
              </Text>
              <Text
                style={tw`text-[11px] ${
                  pending.status === "error" ? "text-danger" : "text-muted"
                }`}
              >
                {pending.status === "uploading"
                  ? "Uploading…"
                  : pending.status === "error"
                    ? "Upload failed — remove and try again"
                    : formatBytes(pending.size) || "Ready"}
              </Text>
            </View>
            {pending.status === "uploading" && (
              <ActivityIndicator size="small" color="#E8590C" style={tw`mr-2.5`} />
            )}
            <TouchableOpacity
              onPress={clearPending}
              hitSlop={10}
              accessibilityLabel="Remove attachment"
            >
              <Text style={tw`text-[15px] text-muted font-semibold`}>✕</Text>
            </TouchableOpacity>
          </View>
        )}
        <View style={tw`flex-row items-end px-3 py-2.5 pb-8`}>
          {!editing && (
            <TouchableOpacity
              style={tw`w-10 h-10 rounded-full items-center justify-center mr-2 bg-sidebar border border-line`}
              onPress={() => setAttachOpen(true)}
              accessibilityLabel="Attach a file"
            >
              <Text style={tw`text-[16px]`}>📎</Text>
            </TouchableOpacity>
          )}
          <TextInput
            ref={inputRef}
            style={[
              tw`flex-1 border border-line rounded-xl bg-sidebar px-3.5 py-2.5 text-[16px] text-ink max-h-28 mr-2.5`,
              { letterSpacing: 0 },
            ]}
            placeholder={
              pending
                ? "Add a caption…"
                : channel || initialTitle
                  ? `Message ${title}`
                  : "Message"
            }
            placeholderTextColor="#A7A399"
            value={draft}
            onChangeText={onChangeDraft}
            multiline
          />
          <TouchableOpacity
            style={tw`w-10 h-10 rounded-full items-center justify-center ${
              canSend && !sending ? "bg-accent" : "bg-line-soft"
            }`}
            onPress={() => void submit()}
            disabled={!canSend || sending}
            accessibilityLabel={editing ? "Save edit" : "Send"}
          >
            {sending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text
                style={tw`text-[18px] font-bold ${canSend ? "text-white" : "text-faint"}`}
              >
                {editing ? "✓" : "↑"}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* Long-press message menu: quick reactions + actions */}
      <Modal
        visible={menuTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuTarget(null)}
      >
        <Pressable
          style={tw`flex-1 bg-black/40 justify-end`}
          onPress={() => setMenuTarget(null)}
          accessible={false}
        >
          <Pressable style={tw`bg-paper rounded-t-2xl px-5 pt-4 pb-10`} accessible={false}>
            <Text style={tw`text-[13px] text-muted mb-3`} numberOfLines={1}>
              {menuTarget?.author.name}
              {menuTarget?.text ? `: ${menuTarget.text}` : ""}
            </Text>
            <View style={tw`flex-row justify-between mb-2`}>
              {QUICK_REACTIONS.map((emoji) => (
                <TouchableOpacity
                  key={emoji}
                  style={tw`w-12 h-12 rounded-xl bg-sidebar items-center justify-center`}
                  onPress={() => menuTarget && react(menuTarget, emoji)}
                >
                  <Text style={tw`text-[26px]`}>{emoji}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={tw`w-12 h-12 rounded-xl bg-sidebar border border-line items-center justify-center`}
                onPress={() => {
                  const target = menuTarget;
                  setMenuTarget(null);
                  setPickerTarget(target);
                }}
                accessibilityLabel="More emoji"
              >
                <Text style={tw`text-[22px] text-muted`}>＋</Text>
              </TouchableOpacity>
            </View>
            <View style={tw`h-px bg-line-soft my-2`} />
            {!!menuTarget?.text && (
              <MenuRow
                glyph="⧉"
                label="Copy text"
                onPress={() => menuTarget && void copyMessage(menuTarget)}
              />
            )}
            <MenuRow
              glyph="↩"
              label="Reply"
              onPress={() => menuTarget && replyQuote(menuTarget)}
            />
            {menuIsOwnText && (
              <MenuRow
                glyph="✎"
                label="Edit message"
                onPress={() => menuTarget && startEdit(menuTarget)}
              />
            )}
            {menuTarget?.mine && (
              <MenuRow
                glyph="🗑"
                label="Delete message"
                danger
                onPress={() => menuTarget && confirmDelete(menuTarget)}
              />
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Attachment source sheet */}
      <Modal
        visible={attachOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setAttachOpen(false)}
      >
        <Pressable
          style={tw`flex-1 bg-black/40 justify-end`}
          onPress={() => setAttachOpen(false)}
          accessible={false}
        >
          <Pressable style={tw`bg-paper rounded-t-2xl px-5 pt-4 pb-10`} accessible={false}>
            <Text style={tw`text-[13px] text-muted mb-2`}>
              Attach to {title}
            </Text>
            <MenuRow glyph="🖼" label="Photo library" onPress={() => void pickPhoto()} />
            <MenuRow glyph="📄" label="Choose a file" onPress={() => void pickFile()} />
          </Pressable>
        </Pressable>
      </Modal>

      {/* Full emoji picker (full-screen sheet with search) */}
      <Modal
        visible={pickerTarget !== null}
        animationType="slide"
        onRequestClose={() => {
          setPickerTarget(null);
          setPickerQuery("");
        }}
      >
        <View style={tw`flex-1 bg-paper pt-14`}>
          <View style={tw`flex-row items-center px-5 pb-3`}>
            <TouchableOpacity
              style={tw`w-11 h-11 rounded-full bg-sidebar items-center justify-center mr-3`}
              onPress={() => {
                setPickerTarget(null);
                setPickerQuery("");
              }}
              accessibilityLabel="Close"
            >
              <Text style={tw`text-[17px] text-ink-2 font-semibold`}>✕</Text>
            </TouchableOpacity>
            <View style={tw`flex-1`}>
              <Text style={tw`text-[18px] font-bold text-ink`}>Add a reaction</Text>
              {!!pickerTarget && (
                <Text style={tw`text-[12px] text-muted`} numberOfLines={1}>
                  to {pickerTarget.author.name}
                  {pickerTarget.text ? `: ${pickerTarget.text}` : ""}
                </Text>
              )}
            </View>
          </View>
          <View style={tw`px-5 pb-3`}>
            <TextInput
              style={[
                tw`border border-line rounded-lg bg-sidebar px-3.5 py-2.5 text-[16px] text-ink`,
                { letterSpacing: 0 },
              ]}
              placeholder="Search emoji"
              placeholderTextColor="#A7A399"
              value={pickerQuery}
              onChangeText={setPickerQuery}
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="while-editing"
            />
          </View>
          <FlatList
            data={filteredEmoji as Array<readonly [string, string]>}
            keyExtractor={([ch]) => ch}
            numColumns={7}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={tw`px-3 pb-10`}
            ListEmptyComponent={
              <Text style={tw`text-center text-[14px] text-muted mt-8`}>
                No emoji match "{pickerQuery.trim()}"
              </Text>
            }
            renderItem={({ item: [ch, name] }) => (
              <TouchableOpacity
                style={tw`w-[53px] h-[48px] items-center justify-center`}
                onPress={() => pickerTarget && react(pickerTarget, ch)}
                accessibilityLabel={name}
              >
                <Text style={tw`text-[28px]`}>{ch}</Text>
              </TouchableOpacity>
            )}
          />
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

function MenuRow({
  glyph,
  label,
  danger = false,
  onPress,
}: {
  glyph: string;
  label: string;
  danger?: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity style={tw`flex-row items-center py-3`} onPress={onPress}>
      <Text style={tw`w-8 text-[17px] ${danger ? "text-danger" : "text-muted"}`}>
        {glyph}
      </Text>
      <Text
        style={tw`text-[16px] font-medium ${danger ? "text-danger" : "text-ink"}`}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function DayDivider({ t }: { t: number }) {
  return (
    <View style={tw`flex-row items-center px-4 py-2.5`}>
      <View style={tw`flex-1 h-px bg-line`} />
      <Text style={tw`text-[12px] font-semibold text-muted mx-3`}>
        {dayLabel(t)}
      </Text>
      <View style={tw`flex-1 h-px bg-line`} />
    </View>
  );
}

function NewMessagesDivider() {
  return (
    <View style={tw`flex-row items-center px-4 py-1.5`}>
      <View style={tw`flex-1 h-px bg-accent`} />
      <Text style={tw`text-[11px] font-bold text-accent mx-3 uppercase tracking-wide`}>
        New messages
      </Text>
      <View style={tw`flex-1 h-px bg-accent`} />
    </View>
  );
}
