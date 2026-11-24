import { afterEach, describe, expect, it, vi } from "vitest";
import { createOpenAIClient } from "../client";
import { listModels as listDeepSeekModels } from "../../deepseek/models";

// The real SDK: what it reads from the environment is what is under test.

const SERVER_ENV = {
  OPENAI_API_KEY: "server-api-key",
  OPENAI_ADMIN_KEY: "server-admin-key",
  OPENAI_ORG_ID: "server-org",
  OPENAI_PROJECT_ID: "server-project",
};

const okModels = () =>
  vi.fn(
    async () =>
      new Response(JSON.stringify({ object: "list", data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
  );

/** Everything a fetch spy was called with, headers included, as text. */
const sentText = (fetch: ReturnType<typeof okModels>): string =>
  fetch.mock.calls
    .map((call) => {
      const [url, init] = call as unknown as [string, RequestInit | undefined];
      return `${url} ${[...new Headers(init?.headers).entries()].join(" ")}`;
    })
    .join("\n");

describe("OpenAI SDK clients and the host's environment", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const stubServerEnv = () => {
    for (const [name, value] of Object.entries(SERVER_ENV)) {
      vi.stubEnv(name, value);
    }
  };

  it("sends none of the server's own credentials from a profile's client", async () => {
    stubServerEnv();
    const fetch = okModels();
    const client = createOpenAIClient({
      baseUrl: "https://gateway.example/v1",
      fetch,
    });
    await client.models.list();

    const sent = sentText(fetch);
    for (const value of Object.values(SERVER_ENV)) {
      expect(sent).not.toContain(value);
    }
  });

  it("lists a keyless provider's models without the server's key", async () => {
    stubServerEnv();
    const fetch = okModels();
    vi.stubGlobal("fetch", fetch);
    // The SDK refuses a client with no key at all; what matters is that
    // the server's key never goes out in its place.
    await listDeepSeekModels({ baseUrl: "" }).catch(() => undefined);

    const sent = sentText(fetch);
    for (const value of Object.values(SERVER_ENV)) {
      expect(sent).not.toContain(value);
    }
  });
});
