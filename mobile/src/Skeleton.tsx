import { useEffect, useRef } from "react";
import { Animated, View } from "react-native";
import tw from "./theme";

/**
 * Gently pulsing placeholder block. Skeletons render instantly on cold start
 * so every screen paints its real layout before its queries resolve — no
 * dead full-screen spinners anywhere on the critical path.
 */
export function Bone({
  w,
  h = 14,
  r = 6,
  style,
}: {
  w: number | `${number}%`;
  h?: number;
  r?: number;
  style?: object;
}) {
  const pulse = useRef(new Animated.Value(0.55)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 650, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.55, duration: 650, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View
      style={[
        tw`bg-line-soft`,
        { width: w, height: h, borderRadius: r, opacity: pulse },
        style,
      ]}
    />
  );
}

/** Card-shaped placeholder rows matching the workspace list layout. */
export function WorkspaceListSkeleton() {
  return (
    <View style={tw`p-4 pt-6`}>
      <Bone w={150} h={13} style={tw`mb-4 ml-1`} />
      {[0, 1, 2].map((i) => (
        <View
          key={i}
          style={tw`bg-paper border border-line rounded-xl px-4 py-3.5 mb-2.5 flex-row items-center`}
        >
          <Bone w={40} h={40} r={8} style={tw`mr-3`} />
          <View style={tw`flex-1`}>
            <Bone w={"55%"} h={15} style={tw`mb-2`} />
            <Bone w={"30%"} h={11} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Sidebar-shaped placeholder matching the channel list layout. */
export function ChannelListSkeleton() {
  return (
    <View style={tw`pt-5 px-5`}>
      <Bone w={90} h={11} style={tw`mb-4`} />
      {[0, 1, 2].map((i) => (
        <View key={i} style={tw`flex-row items-center py-2.5`}>
          <Bone w={18} h={18} r={5} style={tw`mr-3`} />
          <Bone w={`${52 - i * 9}%`} h={14} />
        </View>
      ))}
      <Bone w={120} h={11} style={tw`mt-6 mb-4`} />
      {[0, 1].map((i) => (
        <View key={i} style={tw`flex-row items-center py-2.5`}>
          <Bone w={28} h={28} r={6} style={tw`mr-3`} />
          <Bone w={`${44 - i * 8}%`} h={14} />
        </View>
      ))}
    </View>
  );
}

/** Message-list placeholder: avatar + two-line bubbles, chat-shaped. */
export function MessageListSkeleton() {
  const widths: Array<[number, `${number}%`, `${number}%`]> = [
    [36, "40%", "88%"],
    [36, "32%", "64%"],
    [36, "45%", "78%"],
    [36, "28%", "52%"],
  ];
  return (
    <View style={tw`flex-1 justify-end px-4 pb-4`}>
      {widths.map(([av, name, line], i) => (
        <View key={i} style={tw`flex-row mb-5`}>
          <Bone w={av} h={av} r={8} style={tw`mr-2.5`} />
          <View style={tw`flex-1`}>
            <Bone w={name} h={12} style={tw`mb-2`} />
            <Bone w={line} h={13} />
          </View>
        </View>
      ))}
    </View>
  );
}
