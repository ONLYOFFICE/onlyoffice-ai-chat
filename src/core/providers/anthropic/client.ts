import Anthropic from "@anthropic-ai/sdk";
import type { ProviderCredentials } from "../../../shared/provider-credentials";

/**
 * Build a configured Anthropic SDK client.
 *
 * `dangerouslyAllowBrowser` silences the SDK's default "don't run in the
 * browser" guard — a harmless no-op on the server. TLS pooling is
 * attached to the returned instance, so the client should be reused for
 * the lifetime of a request.
 *
 * The key goes out in `X-Api-Key`, not the `Authorization: Bearer` header
 * SDK 1.x sends by default: a profile's base URL may point at a gateway, and
 * the hosts' fetch proxies may read only `X-Api-Key`. The Claude API accepts
 * either.
 *
 * A missing key is passed as `""`, never left out: SDK 1.x reads an absent
 * one from `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN`, else from its
 * default credential chain, so on a Node host a keyless profile would send
 * the server's own credential to the profile's base URL.
 *
 * @param creds - Base URL (required) and optional API key.
 * @returns A ready-to-use `Anthropic` client.
 */
export const createAnthropicClient = (creds: ProviderCredentials): Anthropic =>
  new Anthropic({
    apiKey: creds.apiKey ?? "",
    baseURL: creds.baseUrl,
    dangerouslyAllowBrowser: true,
    ...(typeof creds.apiKey === "string"
      ? {
          defaultHeaders: { "X-Api-Key": creds.apiKey, Authorization: null },
        }
      : {}),
    ...(creds.fetch ? { fetch: creds.fetch } : {}),
  });
