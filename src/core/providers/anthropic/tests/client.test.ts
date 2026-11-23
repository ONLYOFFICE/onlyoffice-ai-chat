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
