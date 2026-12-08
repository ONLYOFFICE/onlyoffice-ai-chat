import type OpenAI from "openai";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import { createOpenAIClient } from "../openai/client";
import { perplexityInfo } from "./info";

/**
 * The telemetry headers the OpenAI SDK adds to every request. Perplexity's
 * CORS allow-list (`access-control-allow-headers`) is a fixed list without
 * them, so a browser refuses the preflight and the SDK reports
 * "Connection error." before the request is ever sent.
 */
export const SDK_TELEMETRY_HEADERS = [
  "X-Stainless-Arch",
  "X-Stainless-Helper-Method",
  "X-Stainless-Lang",
  "X-Stainless-OS",
  "X-Stainless-Package-Version",
  "X-Stainless-Retry-Count",
  "X-Stainless-Runtime",
  "X-Stainless-Runtime-Version",
  "X-Stainless-Timeout",
] as const;

/**
 * An OpenAI SDK client for Perplexity: an empty base URL means
 * Perplexity's own (left empty, the SDK would fill in api.openai.com and
 * send the key there), and the SDK's telemetry headers are dropped so a
 * browser may call the API directly.
 */
export const createPerplexityClient = (creds: ProviderCredentials): OpenAI =>
  createOpenAIClient(
    { ...creds, baseUrl: creds.baseUrl || perplexityInfo.baseUrl },
    SDK_TELEMETRY_HEADERS
  );
