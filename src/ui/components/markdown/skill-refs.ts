/** A piece of a text: plain, or a skill called by name ("/name"). */
export type SkillRefPart = { text: string; isSkill: boolean };

// A word that starts with a slash, at the start of the text or after a
// space - never glued onto a word, so "and/or" is not one.
const SLASH_WORD = /(^|\s)(\/\S*)/g;
// Punctuation a sentence may put right after a skill's name.
const TRAILING_PUNCTUATION = /[.,;:!?)\]}"'»]+$/;

/**
 * How a skill's name reads in a list: "document-summary" is shown as
 * "Document summary". The name itself is what the draft calls.
 */
export function skillLabel(name: string): string {
  const words = name.replace(/[-_]+/g, " ").trim();
  if (!words) return name;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Splits a text into plain pieces and the skills it calls. A "/name" word is
 * a skill when `isSkill` knows the name; punctuation after it ("/name,")
 * stays plain. With `typing`, the slash word at the very end counts too
 * while it is still being typed - the one the skills menu is open for.
 */
export function splitSkillRefs(
  text: string,
  isSkill: (name: string) => boolean,
  options: { typing?: boolean } = {}
): SkillRefPart[] {
  const parts: SkillRefPart[] = [];
  let plainFrom = 0;
  const push = (from: number, to: number, skill: boolean) => {
    if (to > from) parts.push({ text: text.slice(from, to), isSkill: skill });
  };

  for (const match of text.matchAll(SLASH_WORD)) {
    const word = match[2];
    const start = match.index + match[1].length;
    let end = start + word.length;
    const name = word.slice(1);
    let known = name !== "" && isSkill(name);
    if (!known) {
      const bare = name.replace(TRAILING_PUNCTUATION, "");
      if (bare !== "" && bare !== name && isSkill(bare)) {
        known = true;
        end = start + 1 + bare.length;
      }
    }
    if (!known && !(options.typing && end === text.length)) continue;
    push(plainFrom, start, false);
    push(start, end, true);
    plainFrom = end;
  }
  push(plainFrom, text.length, false);
  return parts;
}
/** The element the markdown renderer draws through `SkillText`. */
export const SKILL_TEXT_TAG = "skill-text";

type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

// Code keeps its text as written, and a link is one target whatever it says.
const OPAQUE_TAGS = new Set(["code", "pre", "a", SKILL_TEXT_TAG]);
const HAS_SLASH_WORD = /(?:^|\s)\/\S/;

const wrapSlashTexts = (node: HastNode) => {
  if (!node.children) return;
  node.children = node.children.map((child) => {
    if (child.type === "text") {
      if (!HAS_SLASH_WORD.test(child.value ?? "")) return child;
      return {
        type: "element",
        tagName: SKILL_TEXT_TAG,
        properties: {},
        children: [child],
      };
    }
    if (child.type === "element" && !OPAQUE_TAGS.has(child.tagName ?? "")) {
      wrapSlashTexts(child);
    }
    return child;
  });
};

/**
 * A rehype plugin: every text that may call a skill ("/name" as a word of
 * its own) is wrapped in a `skill-text` element, which the renderer maps to
 * `SkillText`. The plugin does not know the skills - the component decides
 * which words are ones and draws the rest as plain text.
 */
export const rehypeSkillRefs = () => (tree: unknown) => {
  wrapSlashTexts(tree as HastNode);
};
