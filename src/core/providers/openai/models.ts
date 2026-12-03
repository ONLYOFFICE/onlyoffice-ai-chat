import type { Model as OpenAIModel } from "openai/resources/models";
import { inferCapabilities as inferSharedCapabilities } from "../../../shared/infer-capabilities";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import { createOpenAIClient } from "./client";
import { openaiInfo } from "./info";

/**
 * Infer capabilities from an OpenAI model id.
 *
 * OpenAI's `/v1/models` endpoint returns ids but no capability metadata,
 * so the id is classified by substring. The rules are the `openai` branch
 * of the shared table: this module kept its own copy once, and the two
 * drifted apart on which image ids they recognised.
 *
 * @param id - Model id as returned by the OpenAI API.
 * @returns A `CapabilitiesUI` bitmask.
 * @see inferSharedCapabilities
 */
export const inferCapabilities = (id: string): number =>
  inferSharedCapabilities("openai", id);

/**
 * Fetch the full model list for an OpenAI endpoint and decorate each
 * entry with inferred capabilities and the `reasoning` flag for models
 * listed in {@link openaiInfo.reasoningModels}.
 *
 * Throws whatever the SDK throws on network / auth failures — callers
 * wrap this in `checkProvider`-style error mapping as needed.
 *
 * @param creds - Credentials used to create a throw-away SDK client.
 * @returns Array of {@link Model}.
 */
export const listModels = async (
  creds: ProviderCredentials
): Promise<Model[]> => {
  const client = createOpenAIClient(creds);
  const response: OpenAIModel[] = (await client.models.list()).data;

  return response.map((model) => ({
    id: model.id,
    name: model.id,
    provider: "openai" as const,
    reasoning: openaiInfo.reasoningModels.includes(model.id),
    capabilities: inferCapabilities(model.id),
    // Typed as required by the SDK, but OpenAI-compatible proxies omit it.
    ...(typeof model.created === "number" ? { created: model.created } : {}),
  }));
};
