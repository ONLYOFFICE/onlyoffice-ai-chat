import type { Profile } from "../types";
import { anthropicSupportsProgrammaticTools } from "./anthropic/programmatic-tools";
import { openAISupportsProgrammaticTools } from "./openai/programmatic-tools";

/**
 * Whether a profile's provider can run a program that calls the request's
 * tools, so the engine may open tools to programmatic calls for it. Only
 * the two providers with a documented API for it qualify, and by exact
 * type, like `supportsToolSearch`: an OpenAI-compatible gateway that
 * answers the Responses probe has never heard of the tool.
 *
 * @param profile - The profile of the round.
 * @returns Whether programs may call tools on this profile.
 */
export function supportsProgrammaticTools(
  profile: Pick<
    Profile,
    "providerType" | "modelId" | "useResponsesApi" | "canUseTool"
  >
): boolean {
  if (profile.canUseTool === false) return false;
  if (profile.providerType === "anthropic") {
    return anthropicSupportsProgrammaticTools(profile.modelId);
  }
  if (profile.providerType === "openai") {
    return (
      profile.useResponsesApi === true &&
      openAISupportsProgrammaticTools(profile.modelId)
    );
  }
  return false;
}
