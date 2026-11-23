import { GoogleGenAI } from "@google/genai";
import type { ProviderCredentials } from "../../../shared/provider-credentials";

/**
 * Build a configured Google GenAI client.
 *
 * The GenAI SDK takes credentials via its `httpOptions.baseUrl` rather
 * than a `baseURL` field on the client, so this helper centralizes the
 * slightly different shape and normalizes a missing API key to an empty
 * string (GenAI requires a string).
 *
 * The API version is pinned to `v1beta`: SDK 3 moved its default to `v1`,
 * where the `*-latest` aliases and the preview models users pick are not
 * served.
 *
 * @param creds - Base URL and optional API key.
 * @returns A ready-to-use `GoogleGenAI` client.
 */
export const createGenAIClient = (creds: ProviderCredentials): GoogleGenAI => {
  return new GoogleGenAI({
    apiKey: creds.apiKey ?? "",
    apiVersion: "v1beta",
    httpOptions: {
      ...(creds.baseUrl ? { baseUrl: creds.baseUrl } : {}),
      ...(creds.fetch ? { fetch: creds.fetch } : {}),
    },
  });
};
