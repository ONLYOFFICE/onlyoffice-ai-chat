import type { Profile } from "../types";
import { anthropicSupportsToolSearch } from "./anthropic/tool-search";
import { openAISupportsToolSearch } from "./openai/tool-search";

/**
 * Whether a profile's provider can load a tool on demand, so the engine
 * may defer tools for it. Only the two providers with a documented API
 * for it qualify, and by exact type: the OpenAI-compatible providers
 * inherit the OpenAI request builder, and a gateway that answers the
 * Responses probe would otherwise be sent fields it has never heard of.
 *
 * @param profile - The profile of the round.
 * @returns Whether tools may be deferred on this profile.
 */
export function supportsToolSearch(
  profile: Pick<
    Profile,
    "providerType" | "modelId" | "useResponsesApi" | "canUseTool"
  >
): boolean {
  if (profile.canUseTool === false) return false;
  if (profile.providerType === "anthropic") {
    return anthropicSupportsToolSearch(profile.modelId);
  }
  if (profile.providerType === "openai") {
    return (
      profile.useResponsesApi === true &&
      openAISupportsToolSearch(profile.modelId)
    );
  }
  return false;
}
