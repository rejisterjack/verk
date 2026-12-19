import { isValidEmoji, PICKER_EMOJIS } from "@/lib/reactions";

/** A reaction as Linear reports it on a comment. */
export type LinearReactionNode = {
  /** A normalized name, such as `+1` or `heart`, or the name of a custom workspace emoji. */
  id?: string;
  emoji: string;
  user?: { id?: string; name?: string | null; email: string | null } | null;
};

/**
 * The emoji this workspace shows, by the names Linear gives them. Only an emoji the picker
 * offers is brought: a reaction somebody cannot take back is not a reaction.
 */
const EMOJI_BY_LINEAR_NAME: Record<string, string> = {
  "+1": "👍",
  thumbsup: "👍",
  "-1": "👎",
  thumbsdown: "👎",
  heart: "❤️",
  tada: "🎉",
  partying_face: "🎉",
  rocket: "🚀",
  eyes: "👀",
  pray: "🙏",
  clap: "👏",
  fire: "🔥",
  "100": "💯",
  white_check_mark: "✅",
  heavy_check_mark: "✅",
  x: "❌",
  heavy_multiplication_x: "❌",
  warning: "⚠️",
  bulb: "💡",
  thinking_face: "🤔",
  smile: "😄",
  smiley: "😄",
  joy: "😂",
  sweat_smile: "😅",
  heart_eyes: "😍",
  cry: "😢",
  sob: "😢",
  open_mouth: "😮",
  raised_hands: "🙌",
  muscle: "💪",
  bug: "🐛",
  wrench: "🔧",
  pushpin: "📌",
  hourglass_flowing_sand: "⏳",
  checkered_flag: "🏁",
  test_tube: "🧪",
  memo: "📝",
  lock: "🔒",
  star: "⭐",
};

/**
 * The character a Linear emoji name stands for, or null when this workspace cannot show it: a
 * custom emoji of the source workspace, or one the picker does not offer.
 */
export function linearEmoji(name: string): string | null {
  if (isValidEmoji(name)) return name;
  const emoji =
    EMOJI_BY_LINEAR_NAME[name.replace(/^:|:$/g, "").trim().toLowerCase()];

  return emoji &&
    ((PICKER_EMOJIS as readonly string[]).includes(emoji) ||
      isValidEmoji(emoji))
    ? emoji
    : null;
}
