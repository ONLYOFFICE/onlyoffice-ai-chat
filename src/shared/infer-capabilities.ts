import { CapabilitiesUI } from "./capabilities-ui";

/**
 * Infer capabilities from provider type and model ID.
 * Used to backfill profiles created before capabilities were tracked.
 */
export function inferCapabilities(
  providerType: string,
  modelId: string
): number {
  const id = modelId.toLowerCase();

  // OpenAI's `/v1/models` returns ids with no capability metadata, so this
  // branch is also what `core/providers/openai/models.ts` classifies fresh
  // model lists with — one table for new profiles and backfilled ones.
  if (providerType === "openai") {
    if (id.includes("whisper") || id.includes("tts-1"))
      return CapabilitiesUI.Audio;
    if (id.includes("embedding")) return CapabilitiesUI.Embeddings;
    // `-image`, not `-image-`, so an id that ends in it (`gpt-5-image`)
    // counts as well as `gpt-image-1`.
    if (id === "dall-e-2" || id === "dall-e-3" || id.includes("-image"))
      return CapabilitiesUI.Image;
    if (id.includes("gpt-3.5-turbo-instruct")) return CapabilitiesUI.Chat;
    return CapabilitiesUI.Chat | CapabilitiesUI.Vision;
  }

  if (providerType === "anthropic") {
    if (id.startsWith("claude-2")) return CapabilitiesUI.Chat;
    if (id.startsWith("claude-3-5-haiku")) return CapabilitiesUI.Chat;
    return CapabilitiesUI.Chat | CapabilitiesUI.Vision;
  }

  if (providerType === "mistral") {
    if (id.includes("mistral-embed")) return CapabilitiesUI.Embeddings;
    if (id.includes("pixtral"))
      return CapabilitiesUI.Chat | CapabilitiesUI.Vision;
    if (id.includes("mistral-small") || id.includes("mistral-medium"))
      return CapabilitiesUI.Chat;
    if (id.includes("codestral")) return CapabilitiesUI.Chat;
    return CapabilitiesUI.Chat;
  }

  // Also what `core/providers/xai/models.ts` classifies fresh model lists
  // with. `grok-imagine-*` is xAI's image and video generation family and
  // does not answer chat completions: classed as Chat, it became the model
  // form's default right after the provider was connected (Bug 83730).
  // There is no Video bit; Image keeps those ids out of every chat picker.
  if (providerType === "xai") {
    if (id.includes("vision"))
      return CapabilitiesUI.Chat | CapabilitiesUI.Vision;
    if (id.includes("image") || id.includes("imagine") || id.includes("video"))
      return CapabilitiesUI.Image;
    return CapabilitiesUI.Chat;
  }

  // Also what `core/providers/groq/models.ts` classifies fresh model lists
  // with: every Groq chat model takes tools, a vision one adds Vision.
  if (providerType === "groq") {
    const caps = CapabilitiesUI.Chat | CapabilitiesUI.Tools;
    return id.includes("vision") ? caps | CapabilitiesUI.Vision : caps;
  }

  if (providerType === "zhipu") {
    if (id.includes("cogview") || id.includes("image"))
      return CapabilitiesUI.Image;
    return CapabilitiesUI.Chat | CapabilitiesUI.Tools;
  }

  if (providerType === "stabilityai") {
    return CapabilitiesUI.Image;
  }

  if (providerType === "genai") {
    // Imagen models and the Gemini-native image models (Nano Banana) are
    // image-only; everything else Gemini serves is a chat model.
    if (id.includes("imagen") || id.includes("image"))
      return CapabilitiesUI.Image;
    return CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools;
  }

  // See UNSUPPORTED_CAPABILITIES below.
  if (providerType === "gpt4all") return CapabilitiesUI.Chat;

  // together, openrouter — can't infer without API metadata, use broad default
  // deepseek, ollama, lm-studio, openaicompatible — broad default
  return CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools;
}

/**
 * Capabilities a provider cannot serve with any model, by provider type.
 *
 * GPT4All's server answers 400 to `tools` and to non-string `content`, so
 * none of its models can call a tool or read a picture.
 */
const UNSUPPORTED_CAPABILITIES: Partial<Record<string, number>> = {
  gpt4all: CapabilitiesUI.Tools | CapabilitiesUI.Vision,
};

/**
 * Clear the bits the provider can never serve from a capabilities mask.
 *
 * A profile stores its mask when it is saved, so one saved before a
 * provider lost a capability keeps claiming it; the profiles store runs
 * every loaded profile through this.
 *
 * @param providerType - The profile's provider type.
 * @param capabilities - The stored or inferred mask.
 * @returns The mask without the provider's unsupported bits.
 */
export function withoutUnsupportedCapabilities(
  providerType: string,
  capabilities: number
): number {
  return capabilities & ~(UNSUPPORTED_CAPABILITIES[providerType] ?? 0);
}
