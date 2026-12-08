import { inferCapabilities as inferSharedCapabilities } from "../../../shared/infer-capabilities";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import { createPerplexityClient } from "./client";
import { getPerplexityReasoningSupport } from "./reasoning";

/**
 * Infer capabilities from a Perplexity Agent API model id.
 *
 * The rules are the `perplexity` branch of the shared table, which also
 * backfills stored profiles — one table for both.
 *
 * @param id - Model id as returned by `GET /v1/models` (`vendor/model`).
 * @returns A `CapabilitiesUI` bitmask.
 * @see inferSharedCapabilities
 */
export const inferCapabilities = (id: string): number =>
  inferSharedCapabilities("perplexity", id);

/**
 * Fetch the Perplexity Agent API model list (`GET /v1/models`, the OpenAI
 * List Models shape). The catalogue reports `created: 0` for every model,
 * so the timestamp is dropped; without it the model picker lists the ids
 * alphabetically, which groups them by vendor.
 *
 * @param creds - Credentials used to create a throw-away SDK client.
 * @returns Array of {@link Model}.
 */
export const listModels = async (
  creds: ProviderCredentials
): Promise<Model[]> => {
  const client = createPerplexityClient(creds);

  const response = (await client.models.list()).data;

  // No `contextWindow`: the catalogue has none. The registry's
  // `getContextWindow("perplexity", id)` sizes every id instead — the
  // hosted open models from `./context-window.ts`, the rest from the
  // shared id table.
  return (
    response
      .map((m) => ({
        id: m.id,
        name: m.id,
        provider: "perplexity" as const,
        reasoning: getPerplexityReasoningSupport(m.id).thinks,
        capabilities: inferCapabilities(m.id),
        ...(typeof m.created === "number" && m.created > 0
          ? { created: m.created }
          : {}),
      }))
      // An image or embeddings model has nothing the Agent API serves.
      .filter((m) => m.capabilities !== 0)
  );
};
