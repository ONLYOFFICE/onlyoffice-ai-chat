import { CapabilitiesUI } from "../../../shared/capabilities-ui";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import { createGenAIClient } from "./client";

/**
 * Whether a Gemini model id denotes an image-generation model.
 *
 * `supportedGenerationMethods` alone cannot answer this: Imagen models
 * are identifiable by their `predict` method, but the Gemini-native
 * image models marketed as Nano Banana (`gemini-2.5-flash-image`,
 * `gemini-3-pro-image-preview`, …) generate images through the very same
 * `generateContent` method as every chat model, and the standalone
 * `nano-banana-*` ids carry no `image` segment at all. The id is the
 * only signal that separates them. Veo video models are classified here
 * too: there is no Video capability bit, and Image is the closest
 * non-chat classification.
 *
 * @param modelId - Model id without the `models/` prefix.
 * @returns `true` when the model produces images.
 */
export const isImageModel = (modelId: string): boolean => {
  const id = modelId.toLowerCase();
  return (
    id.includes("imagen") ||
    id.includes("image") ||
    id.includes("banana") ||
    id.includes("veo")
  );
};

/**
 * Id fragments of Gemini catalogue entries that advertise `generateContent`
 * yet cannot run a plain text chat. Each is matched against the lowercased
 * model id.
 *
 * - `tts` — speech synthesis previews: `generateContent` only emits audio.
 * - `live`, `audio` — Live API / native-audio dialog models; some list
 *   `generateContent` next to `bidiGenerateContent` but answer in audio.
 * - `aqa` — attributed question answering (`generateAnswer`-shaped).
 * - `learnlm` — experimental tutoring model, not a general assistant.
 * - `antigravity` — agent previews that reject a system instruction
 *   ("Developer instruction is not enabled", Bug 83730 reopen).
 * - `computer-use`, `robotics`, `deep-research` — task-specific models
 *   whose `generateContent` expects a dedicated tool / interaction loop.
 */
const NON_CHAT_ID_FRAGMENTS = [
  "tts",
  "live",
  "audio",
  "aqa",
  "learnlm",
  "antigravity",
  "computer-use",
  "robotics",
  "deep-research",
] as const;

/**
 * Whether a Gemini model id belongs to a family that cannot serve as a
 * chat model even though it may advertise `generateContent`.
 *
 * @param modelId - Model id without the `models/` prefix.
 * @returns `true` when the model must stay out of chat pickers.
 */
export const isNonChatModel = (modelId: string): boolean => {
  const id = modelId.toLowerCase();
  return NON_CHAT_ID_FRAGMENTS.some((fragment) => id.includes(fragment));
};

/**
 * Infer capabilities from a Gemini model entry.
 *
 * Gemini exposes `supportedGenerationMethods` on each model — we treat
 * `embedContent` as embeddings-only, image / video models (per
 * {@link isImageModel} or a `predict`-style method) as image-only, and
 * only models that both advertise `generateContent` and are not a
 * known non-chat family ({@link isNonChatModel}) as full chat + vision +
 * tools. Everything else — Live / TTS / AQA entries, agent previews, ids
 * with no `generateContent` at all — gets {@link CapabilitiesUI.None} so
 * it is never picked as the default chat model.
 *
 * The catalogue carries no release date, so the model form orders it
 * alphabetically and takes the first Chat-capable entry; tagging every
 * unknown id as Chat made that default land on `antigravity-preview-*`,
 * which then rejected the very first request (Bug 83730).
 *
 * An empty method list (a catalogue entry the SDK did not fully project)
 * is still trusted as a chat model, provided the id is not a known
 * non-chat family — a missing field is not evidence of a missing method.
 *
 * @param methods - The `supportedGenerationMethods` array, if any.
 * @param modelId - Model id, used to spot Gemini-native image models
 *   and non-chat families that advertise no distinguishing method.
 * @returns A bitmask from {@link CapabilitiesUI}.
 */
export const inferCapabilities = (methods: string[], modelId = ""): number => {
  if (methods.includes("embedContent")) return CapabilitiesUI.Embeddings;
  if (
    isImageModel(modelId) ||
    methods.includes("predict") ||
    methods.includes("predictLongRunning")
  )
    return CapabilitiesUI.Image;
  if (isNonChatModel(modelId)) return CapabilitiesUI.None;
  if (methods.length > 0 && !methods.includes("generateContent"))
    return CapabilitiesUI.None;
  return CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools;
};

/**
 * Fetch all pages of Gemini models and project them into {@link Model}.
 *
 * The GenAI SDK returns a pager — we walk every page until `hasNextPage`
 * reports false. Each entry is classified via {@link inferCapabilities}.
 *
 * @param creds - Credentials used to create a throw-away SDK client.
 * @returns Array of {@link Model}.
 */
export const listModels = async (
  creds: ProviderCredentials
): Promise<Model[]> => {
  const client = createGenAIClient(creds);
  const pager = await client.models.list();

  const models: Model[] = [];
  let page = await pager.page;

  while (page.length > 0) {
    for (const model of page) {
      const modelId = model.name?.replace("models/", "") ?? "";
      const methods =
        (model as unknown as Record<string, string[]>)
          .supportedGenerationMethods ?? [];

      models.push({
        id: modelId,
        name: model.displayName || modelId,
        provider: "genai" as const,
        capabilities: inferCapabilities(methods, modelId),
      });
    }

    if (!pager.hasNextPage()) break;
    page = await pager.nextPage();
  }

  return models;
};
