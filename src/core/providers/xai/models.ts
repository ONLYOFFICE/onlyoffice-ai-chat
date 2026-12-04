import OpenAI from "openai";
import { OPENAI_NO_ENV_OPTIONS } from "../openai/client";
import { inferCapabilities as inferSharedCapabilities } from "../../../shared/infer-capabilities";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import { xaiInfo } from "./info";

/**
 * Infer capabilities from an xAI (Grok) model id.
 *
 * | id contains          | capabilities      |
 * |----------------------|-------------------|
 * | `vision`             | Chat + Vision     |
 * | `image` / `imagine`  | Image             |
 * | `video`              | Image             |
 * | otherwise            | Chat              |
 *
 * The rules are the `xai` branch of the shared table, which also backfills
 * stored profiles; see it for why `grok-imagine-*` counts as Image. A copy
 * kept here once drifted from it, and stored profiles missed that fix.
 *
 * @param id - Model id as returned by the xAI API.
 * @returns A `CapabilitiesUI` bitmask.
 * @see inferSharedCapabilities
 */
export const inferCapabilities = (id: string): number =>
  inferSharedCapabilities("xai", id);

/**
 * Fetch the xAI model list via the OpenAI-compatible API.
 *
 * Marks models containing `reasoning` in their id as reasoning-capable.
 * The order is reversed so newest models come first (xAI lists oldest
 * first by default).
 *
 * @param creds - Credentials used to create a throw-away SDK client.
 * @returns Array of {@link Model}, newest-first.
 */
export const listModels = async (
  creds: ProviderCredentials
): Promise<Model[]> => {
  const client = new OpenAI({
    ...OPENAI_NO_ENV_OPTIONS,
    apiKey: creds.apiKey ?? "",
    baseURL: creds.baseUrl || xaiInfo.baseUrl,
    dangerouslyAllowBrowser: true,
  });

  const response = (await client.models.list()).data;

  const models: Model[] = response.map((m) => ({
    id: m.id,
    name: m.id,
    provider: "xai" as const,
    reasoning: m.id.includes("reasoning"),
    capabilities: inferCapabilities(m.id),
    ...(typeof m.created === "number" ? { created: m.created } : {}),
  }));

  // Reversal stays as the ordering fallback for catalogues that report no
  // `created` timestamp; where one is present the picker sorts on it.
  return models.reverse();
};
