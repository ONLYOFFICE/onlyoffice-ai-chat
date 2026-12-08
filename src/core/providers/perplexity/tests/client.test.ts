import { describe, expect, it, vi } from "vitest";
import { createPerplexityClient } from "../client";
import { perplexityInfo } from "../info";

/** Run one real SDK request and return the URL and headers it sent. */
const sentRequest = async (creds: { baseUrl: string; headers?: Record<string, string> }) => {
  const fetch = vi.fn(
    async () =>
      new Response(JSON.stringify({ object: "list", data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
  );
  const client = createPerplexityClient({
    ...creds,
    apiKey: "pplx-key",
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  await client.models.list();
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  return { url: String(url), headers: new Headers(init.headers) };
};

describe("createPerplexityClient", () => {
  it("sends only headers Perplexity's CORS allow-list accepts", async () => {
    const { headers } = await sentRequest({ baseUrl: perplexityInfo.baseUrl });
    const names = [...headers.keys()];
    expect(names.filter((n) => n.startsWith("x-stainless"))).toEqual([]);
    expect(headers.get("authorization")).toBe("Bearer pplx-key");
  });

  it("keeps a header the profile sets itself", async () => {
    const { headers } = await sentRequest({
      baseUrl: perplexityInfo.baseUrl,
      headers: { "X-Stainless-OS": "custom" },
    });
    expect(headers.get("x-stainless-os")).toBe("custom");
  });

  it("calls Perplexity's own host when the base URL is empty", async () => {
    const { url } = await sentRequest({ baseUrl: "" });
    expect(url.startsWith(perplexityInfo.baseUrl)).toBe(true);
  });
});
