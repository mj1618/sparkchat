import { ActivityIndicator, SectionList, Text, TouchableOpacity, View } from "react-native";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import tw, { avatarColor, initials } from "./theme";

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

export default function ChannelsScreen({
  workspaceId,
  onOpenChannel,
  onSwitchWorkspace,
}: {
  workspaceId: Id<"workspaces">;
  onOpenChannel: (channelId: Id<"channels">) => void;
  onSwitchWorkspace: () => void;
}) {
  const workspace = useQuery(api.workspaces.get, { workspaceId });
  const channels = useQuery(api.channels.listForWorkspace, { workspaceId }) as
    | ChannelRow[]
    | undefined;

  const sections =
    channels === undefined
      ? []
      : [
          {
            title: "Channels",
            data: channels.filter(
              (c) => c.kind === "channel" || c.kind === "private"
            ),
          },
          {
            title: "External chats",
            data: channels.filter((c) => c.kind === "external"),
          },
          {
            title: "Direct messages",
            data: channels.filter((c) => c.kind === "dm"),
          },
        ].filter((s) => s.data.length > 0);

  return (
    <View style={tw`flex-1 bg-sidebar`}>
      {/* Header: workspace switcher */}
      <View style={tw`bg-rail px-4 pt-14 pb-4 flex-row items-center`}>
        <TouchableOpacity
          style={tw`w-9 h-9 rounded-lg bg-rail-item items-center justify-center mr-3`}
          onPress={onSwitchWorkspace}
        >
          <Text style={tw`text-white text-[18px]`}>‹</Text>
        </TouchableOpacity>
        <View
          style={[
            tw`w-8 h-8 rounded-md items-center justify-center mr-2.5`,
            { backgroundColor: avatarColor(workspace?.name ?? "?") },
          ]}
        >
          <Text style={tw`text-white font-bold text-[14px]`}>
            {initials(workspace?.name ?? "?")}
          </Text>
        </View>
        <Text style={tw`text-white text-[18px] font-bold flex-1`} numberOfLines={1}>
          {workspace?.name ?? ""}
        </Text>
      </View>

      {channels === undefined ? (
        <View style={tw`flex-1 items-center justify-center`}>
          <ActivityIndicator color="#E8590C" />
        </View>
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
            <Text style={tw`text-[12px] font-semibold text-muted uppercase tracking-wide px-5 pt-5 pb-1.5`}>
              {section.title}
            </Text>
          )}
          renderItem={({ item }) => {
            const unread = item.unreadCount > 0;
            const label =
              item.kind === "dm" ? (item.dmOtherUser?.name ?? "Direct message") : item.name;
            return (
              <TouchableOpacity
                style={tw`flex-row items-center px-5 py-2.5 ${unread ? "bg-paper" : ""}`}
                onPress={() => onOpenChannel(item._id)}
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
              </TouchableOpacity>
            );
          }}
        />
      )}
    </View>
  );
}
