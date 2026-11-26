import { describe, expect, it, vi } from "vitest";
import { createAnthropicClient } from "../client";

/** Send one models request through a client and return its headers. */
const sentHeaders = async (apiKey?: string): Promise<Headers> => {
  const fetch = vi.fn(
    async () =>
      new Response(
        JSON.stringify({ data: [], has_more: false, first_id: null }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
  );
  const client = createAnthropicClient({
    apiKey,
    baseUrl: "https://gateway.example",
    fetch,
  });
  await client.models.list();
  const init = fetch.mock.calls[0] as unknown as [string, RequestInit];
  return new Headers(init[1].headers);
};

describe("providers/anthropic/createAnthropicClient", () => {
  it("sends the key in X-Api-Key and no Authorization header", async () => {
    const headers = await sentHeaders("sk-test");
    expect(headers.get("x-api-key")).toBe("sk-test");
    expect(headers.get("authorization")).toBeNull();
  });
});

describe("providers/anthropic/createAnthropicClient without a key", () => {
  it("never picks up the host's own credentials", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "server-api-key");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "server-auth-token");
    try {
      const headers = await sentHeaders(undefined);
      const sent = [...headers.values()].join(" ");
      expect(sent).not.toContain("server-api-key");
      expect(sent).not.toContain("server-auth-token");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
