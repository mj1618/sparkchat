import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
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
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import tw, { avatarColor, initials } from "./theme";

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

const QUICK_EMOJI = ["👍", "❤️", "😂", "🎉", "👀", "✅"];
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

function timeLabel(t: number): string {
  return new Date(t).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function ChatScreen({
  channelId,
  onBack,
}: {
  channelId: Id<"channels">;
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
  const markRead = useMutation(api.channels.markRead);
  const toggleReaction = useMutation(api.reactions.toggle);
  const setTyping = useMutation(api.typing.set);
  const clearTyping = useMutation(api.typing.clear);

  const [draft, setDraft] = useState("");
  const [reactTarget, setReactTarget] = useState<Message | null>(null);
  const lastTypingSent = useRef(0);

  const messages = (results ?? []) as Message[];
  const newestId = messages[0]?._id;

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

  async function submit() {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    lastTypingSent.current = 0;
    try {
      await send({ channelId, text });
    } catch {
      setDraft(text); // restore on failure
    }
  }

  const title =
    channel === undefined
      ? ""
      : channel.kind === "dm"
        ? (channel.dmOtherUser?.name ?? "Direct message")
        : `${channel.kind === "private" ? "🔒 " : channel.kind === "external" ? "⇄ " : "#"}${channel.name}`;

  function renderItem({ item, index }: { item: Message; index: number }) {
    // List is inverted: index+1 is the OLDER neighbor.
    const older = messages[index + 1];
    const isNewDay = !older || !sameDay(older._creationTime, item._creationTime);
    const grouped =
      !isNewDay &&
      older &&
      !older.system &&
      !item.system &&
      older.authorId === item.authorId &&
      item._creationTime - older._creationTime < GROUP_WINDOW_MS;

    if (item.system) {
      return (
        <View>
          {isNewDay && <DayDivider t={item._creationTime} />}
          <Text style={tw`text-center text-[13px] text-muted py-1.5 px-4`}>
            {item.text}
          </Text>
        </View>
      );
    }

    const isImage = item.fileType?.startsWith("image/") && item.fileUrl;

    return (
      <View>
        {isNewDay && <DayDivider t={item._creationTime} />}
        <Pressable
          onLongPress={() => !item.deleted && setReactTarget(item)}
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
                    <View style={tw`flex-row items-center bg-sidebar border border-line rounded-lg px-3 py-2 mt-1.5 self-start`}>
                      <Text style={tw`text-[16px] mr-2`}>📄</Text>
                      <Text style={tw`text-[14px] text-ink-2 max-w-[220px]`} numberOfLines={1}>
                        {item.fileName}
                      </Text>
                    </View>
                  ) : null}
                  {item.reactions.length > 0 && (
                    <View style={tw`flex-row flex-wrap mt-1`}>
                      {item.reactions.map((r) => (
                        <TouchableOpacity
                          key={r.emoji}
                          style={tw`flex-row items-center rounded-full px-2 py-0.5 mr-1.5 mb-1 border ${
                            r.mine
                              ? "bg-accent-softer border-accent"
                              : "bg-sidebar border-line"
                          }`}
                          onPress={() =>
                            void toggleReaction({ messageId: item._id, emoji: r.emoji })
                          }
                        >
                          <Text style={tw`text-[14px] mr-1`}>{r.emoji}</Text>
                          <Text
                            style={tw`text-[12px] font-semibold ${
                              r.mine ? "text-accent" : "text-muted"
                            }`}
                          >
                            {r.count}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                </>
              )}
            </View>
          </View>
        </Pressable>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={tw`flex-1 bg-paper`}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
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
          {!!channel?.topic && (
            <Text style={tw`text-[#B5B1C4] text-[12px]`} numberOfLines={1}>
              {channel.topic}
            </Text>
          )}
        </View>
      </View>

      {/* Messages (inverted: newest at the bottom of the screen) */}
      {status === "LoadingFirstPage" ? (
        <View style={tw`flex-1 items-center justify-center`}>
          <ActivityIndicator color="#E8590C" />
        </View>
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
          inverted
          data={messages}
          keyExtractor={(m) => m._id}
          renderItem={renderItem}
          contentContainerStyle={tw`pb-3 pt-2`}
          onEndReached={() => {
            if (status === "CanLoadMore") loadMore(40);
          }}
          onEndReachedThreshold={0.4}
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
      <View style={tw`flex-row items-end border-t border-line px-3 py-2.5 pb-8 bg-paper`}>
        <TextInput
          style={tw`flex-1 border border-line rounded-xl bg-sidebar px-3.5 py-2.5 text-[16px] text-ink max-h-28 mr-2.5`}
          placeholder={channel ? `Message ${channel.kind === "dm" ? title : title}` : "Message"}
          placeholderTextColor="#A7A399"
          value={draft}
          onChangeText={onChangeDraft}
          multiline
        />
        <TouchableOpacity
          style={tw`w-10 h-10 rounded-full items-center justify-center ${
            draft.trim() ? "bg-accent" : "bg-line-soft"
          }`}
          onPress={() => void submit()}
          disabled={!draft.trim()}
        >
          <Text
            style={tw`text-[18px] font-bold ${draft.trim() ? "text-white" : "text-faint"}`}
          >
            ↑
          </Text>
        </TouchableOpacity>
      </View>

      {/* Quick-react sheet (long-press a message) */}
      <Modal
        visible={reactTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setReactTarget(null)}
      >
        <Pressable
          style={tw`flex-1 bg-black/40 justify-end`}
          onPress={() => setReactTarget(null)}
        >
          <View style={tw`bg-paper rounded-t-2xl px-5 pt-4 pb-10`}>
            <Text style={tw`text-[13px] text-muted mb-3`}>
              React to {reactTarget?.author.name}
            </Text>
            <View style={tw`flex-row justify-between`}>
              {QUICK_EMOJI.map((emoji) => (
                <TouchableOpacity
                  key={emoji}
                  style={tw`w-12 h-12 rounded-xl bg-sidebar items-center justify-center`}
                  onPress={() => {
                    const target = reactTarget;
                    setReactTarget(null);
                    if (target)
                      void toggleReaction({ messageId: target._id, emoji });
                  }}
                >
                  <Text style={tw`text-[26px]`}>{emoji}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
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
