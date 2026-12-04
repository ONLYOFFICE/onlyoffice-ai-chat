import OpenAI from "openai";
import { OPENAI_NO_ENV_OPTIONS } from "../openai/client";
import { inferCapabilities as inferSharedCapabilities } from "../../../shared/infer-capabilities";
import type { Model } from "../../../shared/model";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import { groqInfo } from "./info";

/**
 * Infer capabilities from a Groq model id.
 *
 * Groq always supports Chat + Tools; vision-capable models add Vision.
 * `whisper` models are audio-only and filtered out before this runs. The
 * rules are the `groq` branch of the shared table, which also backfills
 * stored profiles — a copy kept here once drifted from it.
 *
 * @param id - Model id (lowercased before comparison).
 * @returns A `CapabilitiesUI` bitmask.
 * @see inferSharedCapabilities
 */
export const inferCapabilities = (id: string): number =>
  inferSharedCapabilities("groq", id);

/**
 * Fetch the Groq model list via the OpenAI-compatible API.
 *
 * Excludes `whisper` entries — Groq's Whisper variants are audio-only
 * and not usable for chat.
 *
 * @param creds - Credentials used to create a throw-away SDK client.
 * @returns Array of chat-capable {@link Model}.
 */
export const listModels = async (
  creds: ProviderCredentials
): Promise<Model[]> => {
  const client = new OpenAI({
    ...OPENAI_NO_ENV_OPTIONS,
    apiKey: creds.apiKey ?? "",
    baseURL: creds.baseUrl || groqInfo.baseUrl,
    dangerouslyAllowBrowser: true,
  });

  const response = (await client.models.list()).data;

  return response
    .filter((m) => !m.id.toLowerCase().includes("whisper"))
    .map((m) => ({
      id: m.id,
      name: m.id,
      provider: "groq" as const,
      capabilities: inferCapabilities(m.id.toLowerCase()),
      ...(typeof m.created === "number" ? { created: m.created } : {}),
    }));
};
