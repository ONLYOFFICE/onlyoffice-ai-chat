import type { ThreadMessageLike } from "@assistant-ui/react";
import { CapabilitiesUI } from "../../../shared/capabilities-ui";
import { isMcpImageBlock, parseMcpEnvelope } from "../../../shared/mcp-result";
import logger from "../../../shared/logger";
import type { SendMessageResult } from "../../../shared/send-message-args";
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

type ImageRoute = Pick<
  Profile,
  "providerType" | "basedOn" | "baseUrl" | "modelId"
>;

/**
 * How long a route's refusal of image input is trusted. A refusal is not
 * always the model's: OpenRouter answers "No endpoints found that support
 * image input" as well when the vision endpoints are down for a while or
 * filtered out by the account's routing and data-policy settings, which
 * can change at any time. Past this the route is offered images again and,
 * if it still refuses, remembered for another stretch at the cost of one
 * refused request.
 */
export const IMAGE_REFUSAL_TTL_MS = 10 * 60 * 1000;

/**
 * Routes that answered a request carrying images with a refusal of image
 * input, each with the time its refusal stops being trusted. Until then
 * their later rounds are sent without images straight away instead of
 * being refused once more first.
 */
const imageRefusingRoutes = new Map<string, number>();

const routeKey = (route: Partial<ImageRoute>): string =>
  [route.providerType, route.basedOn, route.baseUrl, route.modelId].join("\n");

const refusesImages = (route: Partial<ImageRoute>): boolean => {
  const key = routeKey(route);
  const until = imageRefusingRoutes.get(key);
  if (until === undefined) return false;
  if (Date.now() < until) return true;
  imageRefusingRoutes.delete(key);
  return false;
};

/**
 * Whether the profile's model is sent images. Only a catalogue's word that
 * the model has no image input holds them back — an External profile reads
 * its catalogue through the provider it is based on — or the route's own
 * recent refusal of an earlier request (see {@link withImageInputFallback}). A
 * profile with no capabilities recorded (unset, `null` or `0` from a
 * host's storage) is sent images as before.
 *
 * @param profile - The profile the round runs on.
 * @returns `false` when the images have to be replaced by a note.
 */
export function takesImages(
  profile: Pick<Profile, "providerType" | "capabilities"> & Partial<ImageRoute>
): boolean {
  if (refusesImages(profile)) return false;
  const catalogue =
    profile.providerType === "external"
      ? profile.basedOn
      : profile.providerType;
  if (!catalogue || !CATALOGUE_PROVIDERS.has(catalogue)) return true;
  if (!profile.capabilities) return true;
  return (profile.capabilities & CapabilitiesUI.Vision) !== 0;
}

/**
 * Phrasings a route uses to refuse a request because it carries an image:
 * OpenRouter's 404 "No endpoints found that support image input", OpenAI's
 * "image_url is only supported by certain models", and the
 * "does not support image input" / "not a multimodal model" of
 * OpenAI-compatible servers. Kept narrow: a match strips the images from
 * the route's later rounds, so an error about one image must not count —
 * neither its size or count ("supports image input up to 20 MB", "does
 * not support images larger than 20 MB", "image input not supported for
 * files larger than 20 MB") nor its format ("does not support image/webp").
 */
const IMAGE_INPUT_REFUSAL = new RegExp(
  [
    "no endpoints found that support image input",
    "image_url is only supported",
    "not a multimodal model",
  ]
    .concat(
      // Only where the phrase ends the clause: whatever follows it
      // ("larger than…", "with more than…", "/webp") narrows it to some
      // images, which the model does take. A clause ends at the end of the
      // text, at punctuation, a quote, a line break, or a spaced dash —
      // llama.cpp's "image input is not supported - hint: …".
      [
        "does(?:n't| not) support (?:images?|image_url|vision)(?: inputs?)?",
        "image input (?:is )?not supported",
      ].map(
        (phrase) =>
          `${phrase}(?: for this model)?(?=\\s*$|\\s+-\\s|[.,;:!?)\\]"'\\r\\n])`
      )
    )
    .join("|"),
  "i"
);

/** Whether a stream's final message is a refusal of image input. */
export function isImageInputRefusal(message: ThreadMessageLike): boolean {
  const status = message.status as
    { type?: string; reason?: string; error?: unknown } | undefined;
  if (status?.type !== "incomplete" || status.reason !== "error") return false;
  const error = status.error as
    { message?: unknown; cause?: { message?: unknown } } | undefined;
  return [error?.message, error?.cause?.message].some(
    (text) => typeof text === "string" && IMAGE_INPUT_REFUSAL.test(text)
  );
}

/**
 * Run a round and, when the route refuses it for the images it carries
 * before streaming anything, run it once more with every image replaced by
 * {@link IMAGE_NOT_SHOWN_TEXT}. The Vision bit can be wrong for the model:
 * a profile saved without capabilities gets an id-based guess, and an
 * OpenAI-compatible server states none. Without the retry the user sees
 * the route's error (OpenRouter: "404 No endpoints found that support
 * image input") and the task stops, e.g. right after a tool rendered a
 * page preview.
 *
 * The route is remembered for {@link IMAGE_REFUSAL_TTL_MS}, so
 * {@link takesImages} holds images back from its later rounds.
 *
 * @param route - The profile the round runs on.
 * @param messages - The round's messages, images still in them.
 * @param run - Sends the given messages and streams the answer.
 */
export async function* withImageInputFallback(
  route: Partial<ImageRoute>,
  messages: ThreadMessageLike[],
  run: (messages: ThreadMessageLike[]) => AsyncGenerator<SendMessageResult>
): AsyncGenerator<SendMessageResult> {
  const stripped = withoutImages(messages);
  if (stripped.every((message, i) => message === messages[i])) {
    yield* run(messages);
    return;
  }

  let streamed = false;
  for await (const result of run(messages)) {
    if (
      "isEnd" in result &&
      !streamed &&
      isImageInputRefusal(result.responseMessage)
    ) {
      logger.warn(
        `Model "${route.modelId}" refused image input; sending the round without images`
      );
      imageRefusingRoutes.set(
        routeKey(route),
        Date.now() + IMAGE_REFUSAL_TTL_MS
      );
      yield* run(stripped);
      return;
    }
    streamed = true;
    yield result;
  }
}

/** Forget the routes remembered by {@link withImageInputFallback}. For tests. */
export function resetImageRefusingRoutes(): void {
  imageRefusingRoutes.clear();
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
