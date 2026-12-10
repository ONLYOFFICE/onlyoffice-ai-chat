import { CapabilitiesUI } from "./capabilities-ui";

/** The vendor prefixes of Perplexity ids, by the branch that classes them. */
const PERPLEXITY_ROUTED_VENDORS: Partial<Record<string, string>> = {
  anthropic: "anthropic",
  google: "genai",
  openai: "openai",
  xai: "xai",
};

/**
 * Routed models the vendor branches would give Vision but that read text
 * only: OpenAI's open-weight gpt-oss and the o1 / o3 minis.
 */
const PERPLEXITY_TEXT_ONLY = /gpt-oss|(?:^|\/)o[13]-mini/;

/**
 * Perplexity ids, routed or hosted, that name a job the Agent API does not
 * serve: embeddings (`pplx-embed-*`, `gemini-embedding-*`), reranking,
 * speech (`*-tts`, `*-transcribe`, whisper), moderation, images, audio and
 * realtime sessions (`gpt-4o-audio-*`, `*-realtime-*`, Gemini Live),
 * video and music (sora, veo, lyria), computer use. The short family
 * names are matched as whole id segments, so a chat id that merely
 * contains them (`olive`, `sorawind`) is not caught.
 */
const PERPLEXITY_NOT_CHAT =
  /embed|rerank|tts|whisper|transcri|speech|moderation|image|imagine|realtime|audio|computer-use|(?:^|[-/])(?:live|sora|veo|lyria)(?:-|$)/;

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

  // Perplexity's catalogue carries no capability metadata, so this branch
  // is also what `core/providers/perplexity/models.ts` classifies its
  // model list with. A routed `vendor/model` id is read through that
  // vendor's own branch above — a grok without `vision` stays text-only —
  // and every chat model takes tools through the Agent API. The Agent API
  // only chats: it has no image, audio or embeddings endpoint, so those
  // bits are dropped, and a model with nothing else left (`gpt-image-*`,
  // `imagen-*`) gets 0, which the model list leaves out. Of the open
  // models Perplexity hosts, Sonar and Kimi K3 read images; the rest
  // (DeepSeek, GLM, Nemotron) are text-only.
  if (providerType === "perplexity") {
    // An id that names a non-chat job gets 0, routed or hosted: the
    // vendor branches miss most of these (embeddings on Gemini, speech and
    // moderation on OpenAI) because their own APIs serve them.
    if (PERPLEXITY_NOT_CHAT.test(id)) return 0;
    const slash = id.indexOf("/");
    const prefix = id.slice(0, slash);
    // own keys only: a prefix such as `constructor` must not find
    // Object.prototype's members
    const vendor = Object.hasOwn(PERPLEXITY_ROUTED_VENDORS, prefix)
      ? PERPLEXITY_ROUTED_VENDORS[prefix]
      : undefined;
    if (slash > 0 && vendor) {
      let caps =
        inferCapabilities(vendor, id.slice(slash + 1)) &
        (CapabilitiesUI.Chat | CapabilitiesUI.Vision);
      if (caps & CapabilitiesUI.Chat) caps |= CapabilitiesUI.Tools;
      if (PERPLEXITY_TEXT_ONLY.test(id)) caps &= ~CapabilitiesUI.Vision;
      return caps;
    }
    // Any other unknown hosted id stays a chat model, so a chat model
    // Perplexity adds later still shows up.
    return /(?:^|\/)sonar(?:-|$)|kimi-k3/.test(id)
      ? CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools
      : CapabilitiesUI.Chat | CapabilitiesUI.Tools;
  }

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
