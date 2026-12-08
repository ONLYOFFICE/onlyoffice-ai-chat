import OpenAI from "openai";
import type { ProviderCredentials } from "../../../shared/provider-credentials";

/**
 * Placeholder API key fed to the SDK when none is configured. The OpenAI
 * SDK constructor throws `Missing credentials` on an empty `apiKey`
 * regardless of `baseURL`, so a dummy value is required just to build the
 * client. The accompanying `Authorization: null` default header below then
 * strips the bearer entirely, so keyless backends (vLLM, LM Studio,
 * Ollama, proxies) never see a bogus token.
 */
const PLACEHOLDER_API_KEY = "no-key";

/**
 * Options that keep the OpenAI SDK from reading the host's environment. It
 * reads `OPENAI_ADMIN_KEY`, `OPENAI_ORG_ID` and `OPENAI_PROJECT_ID` for any
 * option left out (`OPENAI_API_KEY` too, for a missing key), and sends the
 * organization and project as headers on every request. A profile's
 * credentials are all this library sends, so on a Node host none of the
 * server's own may reach the profile's base URL. Spread into every
 * `new OpenAI(...)`.
 */
export const OPENAI_NO_ENV_OPTIONS = {
  adminAPIKey: null,
  organization: null,
  project: null,
} as const;

/**
 * Build a configured OpenAI SDK client.
 *
 * `dangerouslyAllowBrowser` is enabled so the SDK stays silent about its
 * default "don't run in the browser" guard — a harmless no-op on the
 * server. HTTPS/TLS pooling is attached to the returned instance, so the
 * client should be reused across SDK calls for the lifetime of a request.
 *
 * @param creds - Base URL (required) and optional API key. With no key the
 *   client is built with a placeholder and the `Authorization` header is
 *   dropped entirely, so OpenAI-compatible endpoints that don't require
 *   auth work without ever receiving a bogus bearer token.
 * @param omitHeaders - Headers the SDK adds on its own that this backend
 *   must not receive (a browser endpoint whose CORS allow-list lacks
 *   them). Each is dropped unless `creds.headers` sets it.
 * @returns A ready-to-use `OpenAI` client.
 */
export const createOpenAIClient = (
  creds: ProviderCredentials,
  omitHeaders: readonly string[] = []
): OpenAI => {
  // null deletes a header the SDK would add
  const headers: Record<string, string | null> = Object.fromEntries(
    omitHeaders.map((name) => [name, null])
  );
  // Caller-supplied headers win over anything the SDK derives.
  Object.assign(headers, creds.headers);
  // No key and no explicit Authorization → strip the header entirely so the
  // SDK never sends the placeholder bearer (null deletes it).
  const hasAuthHeader = Object.keys(headers).some(
    (k) => k.toLowerCase() === "authorization"
  );
  if (!creds.apiKey && !hasAuthHeader) {
    headers.Authorization = null;
  }

  return new OpenAI({
    ...OPENAI_NO_ENV_OPTIONS,
    apiKey: creds.apiKey || PLACEHOLDER_API_KEY,
    baseURL: creds.baseUrl,
    dangerouslyAllowBrowser: true,
    ...(Object.keys(headers).length > 0 ? { defaultHeaders: headers } : {}),
    ...(creds.fetch ? { fetch: creds.fetch } : {}),
  });
};
