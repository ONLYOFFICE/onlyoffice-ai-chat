import type { ThreadMessageLike } from "@assistant-ui/react";
import { CapabilitiesUI } from "../../../shared/capabilities-ui";
import { isMcpImageBlock, parseMcpEnvelope } from "../../../shared/mcp-result";

/** What the model reads where an image was. */
export const IMAGE_NOT_SHOWN_TEXT =
  "[image not shown: this model does not take images]";

/**
 * Whether the profile's model takes images. A profile saved before
 * capabilities were recorded has none, and is sent images as before.
 */
export function takesImages(capabilities: number | undefined): boolean {
  return (
    capabilities === undefined || (capabilities & CapabilitiesUI.Vision) !== 0
  );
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
