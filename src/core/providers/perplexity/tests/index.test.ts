import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReasoningLevel } from "../../../../shared/reasoning-level";
import { ProviderErrors } from "../../errors";
import { perplexityInfo } from "../info";
import { PerplexityProvider } from "../index";

const { chatCreateMock, modelsListMock, responsesCreateMock } = vi.hoisted(
  () => ({
    chatCreateMock: vi.fn(),
    modelsListMock: vi.fn(),
    responsesCreateMock: vi.fn(),
  })
);

vi.mock("openai", () => ({
  default: class MockOpenAI {
    chat = { completions: { create: chatCreateMock } };
    models = { list: modelsListMock };
    responses = { create: responsesCreateMock };
  },
}));

async function* responsesIter(events: unknown[]) {
  for (const e of events) yield e;
}

const completed = () => ({
  type: "response.completed",
  sequence_number: 1,
  response: {},
});

async function drain<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of gen) out.push(item);
  return out;
}

const creds = { baseUrl: perplexityInfo.baseUrl, apiKey: "pplx-key" };

const httpError = (status: number, contentType = "application/json") =>
  Object.assign(new Error(`status ${status}`), {
    status,
    headers: new Headers({ "content-type": contentType }),
  });

/**
 * An SDK error from a transport that dropped the upstream headers: only
 * the body the SDK parsed (`error`, unset when it was not JSON) is left.
 */
const headerlessError = (status: number, body?: unknown) =>
  Object.assign(new Error(`status ${status}`), {
    status,
    headers: new Headers(),
    error: body,
  });

describe("PerplexityProvider", () => {
  beforeEach(() => {
    chatCreateMock.mockReset();
    modelsListMock.mockReset();
    responsesCreateMock.mockReset();
  });

  it("returns canonical name/baseUrl", () => {
    expect(PerplexityProvider.getName()).toBe(perplexityInfo.name);
    expect(PerplexityProvider.getBaseUrl()).toBe(perplexityInfo.baseUrl);
  });

  it("answers the Responses probe without a request and has no other transport", async () => {
    const p = new PerplexityProvider(creds);
    expect(await p.checkResponsesApi()).toBe(true);
    expect(p.responsesOnly()).toBe(true);
    expect(responsesCreateMock).not.toHaveBeenCalled();
  });

  it("sends a chat round to the Responses API even when the profile says otherwise", async () => {
    responsesCreateMock.mockResolvedValueOnce(responsesIter([completed()]));
    const p = new PerplexityProvider({ ...creds, sessionId: "thread-1" });
    await drain(
      p.sendMessage({
        messages: [{ role: "user", content: "Q" }],
        model: "anthropic/claude-sonnet-5-5",
        systemPrompt: "be brief",
        reasoningLevel: "high",
        useResponsesApi: false,
      })
    );
    expect(chatCreateMock).not.toHaveBeenCalled();
    const payload = responsesCreateMock.mock.calls[0]?.[0];
    expect(payload.model).toBe("anthropic/claude-sonnet-5-5");
    expect(payload.instructions).toBe("be brief");
    expect(payload.reasoning).toEqual({ effort: "high" });
    expect(payload.prompt_cache_key).toBe("thread-1");
  });

  it("keeps prompt_cache_key off a base URL that is not Perplexity's", async () => {
    responsesCreateMock.mockResolvedValueOnce(responsesIter([completed()]));
    const p = new PerplexityProvider({
      baseUrl: "https://proxy.corp.example/perplexity/v1",
      apiKey: "pplx-key",
      sessionId: "thread-1",
    });
    await drain(
      p.sendMessage({
        messages: [{ role: "user", content: "Q" }],
        model: "anthropic/claude-sonnet-5-5",
        systemPrompt: "",
      })
    );
    expect(responsesCreateMock.mock.calls[0]?.[0]).not.toHaveProperty(
      "prompt_cache_key"
    );
  });

  it("sends a one-shot prompt to the Responses API too", async () => {
    responsesCreateMock.mockResolvedValueOnce({ output_text: "answer" });
    const p = new PerplexityProvider(creds);
    const out = await p.sendMessageSync({
      messages: [{ role: "user", content: "Q" }],
      model: "perplexity/sonar",
      systemPrompt: "",
    });
    expect(out).toBe("answer");
    expect(chatCreateMock).not.toHaveBeenCalled();
    expect(responsesCreateMock.mock.calls[0]?.[0].reasoning).toBeUndefined();
  });

  describe("reasoning Responses fields", () => {
    const fieldsOf = (model: string, level: ReasoningLevel) =>
      (
        new PerplexityProvider(creds) as unknown as {
          reasoningResponsesFields: (
            model: string,
            level: ReasoningLevel,
            opts?: { summary?: boolean }
          ) => Record<string, unknown>;
        }
      ).reasoningResponsesFields(model, level, { summary: true });

    it("passes each depth under its own name and never asks for a summary", () => {
      expect(fieldsOf("openai/gpt-6-sol", "low")).toEqual({
        reasoning: { effort: "low" },
      });
      expect(fieldsOf("openai/gpt-6-sol", "max")).toEqual({
        reasoning: { effort: "max" },
      });
    });

    it("sends off as the lowest depth, the scale having no none", () => {
      expect(fieldsOf("xai/grok-4.7", "off")).toEqual({
        reasoning: { effort: "low" },
      });
    });

    it("sends nothing to Sonar, which does not reason", () => {
      expect(fieldsOf("perplexity/sonar", "high")).toEqual({});
    });

    it("sends nothing to a model that thinks without the knob", () => {
      expect(fieldsOf("xai/grok-4-1-fast", "high")).toEqual({});
    });

    it("clamps to the routed vendor's depths", () => {
      expect(fieldsOf("openai/gpt-5-pro", "low")).toEqual({
        reasoning: { effort: "medium" },
      });
    });

    it("sends max as xhigh where the vendor stops there", () => {
      expect(fieldsOf("xai/grok-4.7", "max")).toEqual({
        reasoning: { effort: "xhigh" },
      });
    });
  });

  it("fills an empty base URL with Perplexity's, never the SDK's default", () => {
    const p = new PerplexityProvider({ baseUrl: "", apiKey: "pplx-key" });
    expect((p as unknown as { creds: { baseUrl: string } }).creds.baseUrl).toBe(
      perplexityInfo.baseUrl
    );
  });

  describe("checkProvider", () => {
    it("checks a key that comes as the profile's Authorization header", async () => {
      responsesCreateMock.mockRejectedValueOnce(httpError(400));
      expect(
        await PerplexityProvider.checkProvider({
          baseUrl: perplexityInfo.baseUrl,
          headers: { authorization: "Bearer pplx-key" },
        })
      ).toBe(true);
      expect(responsesCreateMock).toHaveBeenCalledTimes(1);
    });

    it("takes an endpoint that accepts an empty request for a wrong URL", async () => {
      responsesCreateMock.mockResolvedValueOnce({});
      expect(await PerplexityProvider.checkProvider(creds)).toEqual(
        ProviderErrors.invalidUrl()
      );
    });

    it("reports an empty key without a request", async () => {
      const out = await PerplexityProvider.checkProvider({
        baseUrl: perplexityInfo.baseUrl,
      });
      expect(out).toEqual(ProviderErrors.emptyKey());
      expect(responsesCreateMock).not.toHaveBeenCalled();
    });

    it.each([400, 422])(
      "accepts the key when the empty request fails validation (%i)",
      async (status) => {
        responsesCreateMock.mockRejectedValueOnce(httpError(status));
        expect(await PerplexityProvider.checkProvider(creds)).toBe(true);
        expect(modelsListMock).not.toHaveBeenCalled();
      }
    );

    it("asks once, briefly, without the SDK's retries or its long timeout", async () => {
      responsesCreateMock.mockRejectedValueOnce(httpError(503));
      await PerplexityProvider.checkProvider(creds);
      expect(responsesCreateMock.mock.calls[0]?.[1]).toEqual({
        maxRetries: 0,
        timeout: 15_000,
      });
    });

    it("does not blame the key for a 403 that is not JSON", async () => {
      responsesCreateMock.mockRejectedValueOnce(httpError(403, "text/html"));
      expect(await PerplexityProvider.checkProvider(creds)).toEqual(
        ProviderErrors.connectionFailed()
      );
    });

    it("takes a 400 that is not JSON for a wrong URL", async () => {
      responsesCreateMock.mockRejectedValueOnce(httpError(400, "text/html"));
      expect(await PerplexityProvider.checkProvider(creds)).toEqual(
        ProviderErrors.invalidUrl()
      );
    });

    describe("through a transport that drops the upstream headers", () => {
      it.each([400, 422])(
        "accepts the key on a JSON validation error (%i)",
        async (status) => {
          responsesCreateMock.mockRejectedValueOnce(
            headerlessError(status, { message: "input is required" })
          );
          expect(await PerplexityProvider.checkProvider(creds)).toBe(true);
        }
      );

      it("takes a 400 whose body is not JSON for a wrong URL", async () => {
        responsesCreateMock.mockRejectedValueOnce(headerlessError(400));
        expect(await PerplexityProvider.checkProvider(creds)).toEqual(
          ProviderErrors.invalidUrl()
        );
      });

      it("rejects the key on a JSON 403", async () => {
        responsesCreateMock.mockRejectedValueOnce(
          headerlessError(403, { message: "forbidden" })
        );
        expect(await PerplexityProvider.checkProvider(creds)).toEqual(
          ProviderErrors.invalidKey("status 403")
        );
      });

      it("does not blame the key for a 403 whose body is not JSON", async () => {
        responsesCreateMock.mockRejectedValueOnce(headerlessError(403));
        expect(await PerplexityProvider.checkProvider(creds)).toEqual(
          ProviderErrors.connectionFailed()
        );
      });
    });

    it.each([401, 403])("rejects the key on %i", async (status) => {
      responsesCreateMock.mockRejectedValueOnce(httpError(status));
      expect(await PerplexityProvider.checkProvider(creds)).toEqual(
        ProviderErrors.invalidKey(`status ${status}`)
      );
    });

    it.each([429, 500, 503])(
      "neither passes nor blames the key on a rate limit or an outage (%i)",
      async (status) => {
        responsesCreateMock.mockRejectedValueOnce(httpError(status));
        expect(await PerplexityProvider.checkProvider(creds)).toEqual(
          ProviderErrors.connectionFailed(`status ${status}`)
        );
      }
    );

    it.each([404, 405])("reports a wrong URL on %i", async (status) => {
      responsesCreateMock.mockRejectedValueOnce(httpError(status));
      expect(await PerplexityProvider.checkProvider(creds)).toEqual(
        ProviderErrors.invalidUrl(`status ${status}`)
      );
    });

    it("reports a base URL that does not parse as a wrong URL", async () => {
      responsesCreateMock.mockRejectedValueOnce(new TypeError("Invalid URL"));
      expect(await PerplexityProvider.checkProvider(creds)).toEqual(
        ProviderErrors.invalidUrl()
      );
    });

    it("reports a request that got no answer as a failed connection", async () => {
      responsesCreateMock.mockRejectedValueOnce(new Error("Connection error."));
      expect(await PerplexityProvider.checkProvider(creds)).toEqual(
        ProviderErrors.connectionFailed()
      );
      responsesCreateMock.mockRejectedValueOnce(new Error("Request timed out."));
      expect(await PerplexityProvider.checkProvider(creds)).toEqual(
        ProviderErrors.connectionFailed()
      );
    });
  });

  it("refuses image generation instead of calling an endpoint that does not exist", async () => {
    const p = new PerplexityProvider(creds);
    await expect(
      p.imageGeneration({ model: "openai/gpt-image-1", prompt: "a cat" })
    ).rejects.toThrow(/does not support image generation/);
  });

  it("delegates getProviderModels", async () => {
    modelsListMock.mockResolvedValueOnce({
      data: [{ id: "perplexity/sonar", created: 0 }],
    });
    const out = await PerplexityProvider.getProviderModels(creds);
    expect(out[0].provider).toBe("perplexity");
  });
});
