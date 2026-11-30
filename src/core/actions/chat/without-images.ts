import type { ThreadMessageLike } from "@assistant-ui/react";
import { CapabilitiesUI } from "../../../shared/capabilities-ui";
import { isMcpImageBlock, parseMcpEnvelope } from "../../../shared/mcp-result";
import type { Profile } from "../../types";

/** What the model reads where an image was. */
export const IMAGE_NOT_SHOWN_TEXT =
  "[image not shown: this model does not take images]";

/**
 * Providers whose Vision bit is read from the route's own catalogue
 * (`input_modalities`). Everywhere else the bit is guessed from the model
 * id (xAI, Groq and Together look for "vision" in it) and only filters
 * the model pickers: such a guess must not take an image away.
 */
const CATALOGUE_PROVIDERS: ReadonlySet<string> = new Set([
  "openrouter",
  "onlyoffice",
]);

/**
 * Whether the profile's model is sent images. Only a catalogue's word that
 * the model has no image input holds them back; a profile with no
 * capabilities recorded (unset, `null` or `0` from a host's storage) is
 * sent images as before.
 *
 * @param profile - The profile the round runs on.
 * @returns `false` when the images have to be replaced by a note.
 */
export function takesImages(
  profile: Pick<Profile, "providerType" | "capabilities">
): boolean {
  if (!CATALOGUE_PROVIDERS.has(profile.providerType)) return true;
  if (!profile.capabilities) return true;
  return (profile.capabilities & CapabilitiesUI.Vision) !== 0;
}

type Part = Exclude<ThreadMessageLike["content"], string>[number];

const NOTE = { type: "text" as const, text: IMAGE_NOT_SHOWN_TEXT };

function withoutImagesInPart(part: Part): Part {
  if (part.type === "image") return NOTE;
  if (part.type !== "tool-call" || part.result === undefined) return part;
  const env = parseMcpEnvelope(part.result);
  if (!env || !env.content!.some(isMcpImageBlock)) return part;
  return {
    ...part,
    result: JSON.stringify({
      ...env,
      content: env.content!.map((block) =>
        isMcpImageBlock(block) ? NOTE : block
      ),
    }),
  };
}

/**
 * `messages` with every image — attached by the user or returned by a
 * tool — replaced by {@link IMAGE_NOT_SHOWN_TEXT}, for a model without
 * image input: such a route answers the whole request with an error
 * (OpenRouter: 404 "No endpoints found that support image input").
 */
export function withoutImages(
  messages: ThreadMessageLike[]
): ThreadMessageLike[] {
  return messages.map((message) => {
    if (typeof message.content === "string") return message;
    const content = message.content.map(withoutImagesInPart);
    return content.some((part, i) => part !== message.content[i])
      ? ({ ...message, content } as ThreadMessageLike)
      : message;
  });
}
