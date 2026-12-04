import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SendMessageArgs } from "../../../../shared/send-message-args";
import { gpt4allInfo } from "../info";
import { GPT4AllProvider } from "../index";
import { GPT4ALL_MAX_TOKENS } from "../request";

const { modelsListMock, createMock, ctorMock } = vi.hoisted(() => ({
  modelsListMock: vi.fn(),
  createMock: vi.fn(),
  ctorMock: vi.fn(),
}));

vi.mock("openai", () => ({
  default: class MockOpenAI {
    models = { list: modelsListMock };
    chat = { completions: { create: createMock } };
    constructor(opts: unknown) {
      ctorMock(opts);
    }
  },
}));

const completion = (content: string) => ({
  id: "placeholder",
  object: "chat.completion",
  created: 1,
  model: "qwen",
  choices: [
    {
      index: 0,
      message: { role: "assistant", content },
      finish_reason: "stop",
    },
  ],
  usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
});

const drain = async (gen: AsyncGenerator<unknown>) => {
  const out: unknown[] = [];
  for await (const item of gen) out.push(item);
  return out;
};

describe("GPT4AllProvider", () => {
  beforeEach(() => {
    modelsListMock.mockReset();
    createMock.mockReset();
    ctorMock.mockReset();
  });

  it("returns canonical name/baseUrl", () => {
    expect(GPT4AllProvider.getName()).toBe(gpt4allInfo.name);
    expect(GPT4AllProvider.getBaseUrl()).toBe(gpt4allInfo.baseUrl);
  });

  it("defaults baseUrl and apiKey when missing", () => {
    new GPT4AllProvider({ baseUrl: "" } as unknown as never);
    expect(ctorMock).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: gpt4allInfo.baseUrl,
        apiKey: "gpt4all",
      })
    );
  });

  it("keeps the host's fetch, so chat requests take the proxy", () => {
    const fetch = vi.fn();
    new GPT4AllProvider({ baseUrl: "http://ds:4892/v1", fetch });
    expect(ctorMock).toHaveBeenCalledWith(expect.objectContaining({ fetch }));
  });

  it("sends a chat round as one non-streaming request without tools", async () => {
    createMock.mockResolvedValueOnce(completion("OK"));
    const provider = new GPT4AllProvider({ baseUrl: "http://ds:4892/v1" });

    const out = await drain(
      provider.sendMessage({
        messages: [
          { role: "user", content: [{ type: "text", text: "say ok" }] },
        ],
        model: "qwen",
        systemPrompt: "sys",
        tools: [
          {
            name: "insert_text",
            description: "d",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      } as unknown as SendMessageArgs)
    );

    expect(createMock).toHaveBeenCalledTimes(1);
    const [body] = createMock.mock.calls[0];
    expect(body).toEqual({
      model: "qwen",
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "say ok" },
      ],
      max_tokens: GPT4ALL_MAX_TOKENS,
      stream: false,
    });

    const last = out.at(-1) as {
      isEnd: boolean;
      responseMessage: { content: Array<{ type: string; text?: string }> };
    };
    expect(last.isEnd).toBe(true);
    expect(last.responseMessage.content).toContainEqual(
      expect.objectContaining({ type: "text", text: "OK" })
    );
  });

  it("flattens tool rounds and reasoning out of the history", async () => {
    createMock.mockResolvedValueOnce(completion("done"));
    const provider = new GPT4AllProvider({ baseUrl: "http://ds:4892/v1" });

    await drain(
      provider.sendMessage({
        messages: [
          { role: "user", content: "hi" },
          {
            role: "assistant",
            content: [
              { type: "reasoning", text: "thinking" },
              {
                type: "tool-call",
                toolCallId: "c1",
                toolName: "t",
                args: {},
                argsText: "{}",
                result: "42",
              },
              { type: "text", text: "It is 42." },
            ],
          },
          { role: "user", content: "thanks" },
        ],
        model: "qwen",
        systemPrompt: "sys",
      } as unknown as SendMessageArgs)
    );

    const [body] = createMock.mock.calls[0];
    for (const message of body.messages) {
      expect(Object.keys(message).sort()).toEqual(["content", "role"]);
      expect(typeof message.content).toBe("string");
      expect(["system", "user", "assistant"]).toContain(message.role);
    }
    expect(body.messages).toEqual([
      { role: "system", content: "sys" },
      { role: "user", content: "hi" },
      { role: "user", content: "Tool result:\n42" },
      { role: "assistant", content: "It is 42." },
      { role: "user", content: "thanks" },
    ]);
  });

  it("reports a server error as the reply's error", async () => {
    createMock.mockRejectedValueOnce(new Error("'stream' is not supported"));
    const provider = new GPT4AllProvider({ baseUrl: "http://ds:4892/v1" });
    const out = await drain(
      provider.sendMessage({
        messages: [{ role: "user", content: "x" }],
        model: "qwen",
        systemPrompt: "",
      } as unknown as SendMessageArgs)
    );
    expect(out).toHaveLength(1);
    expect((out[0] as { isEnd: boolean }).isEnd).toBe(true);
  });

  it("sends one-shot prompts in the same shape", async () => {
    createMock.mockResolvedValueOnce(completion("Title"));
    const provider = new GPT4AllProvider({ baseUrl: "http://ds:4892/v1" });
    await expect(
      provider.sendMessageSync({
        messages: [{ role: "user", content: "x" }],
        model: "qwen",
        systemPrompt: "sys",
      } as never)
    ).resolves.toBe("Title");
    expect(createMock.mock.calls[0][0]).toEqual({
      model: "qwen",
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "x" },
      ],
      max_tokens: GPT4ALL_MAX_TOKENS,
      stream: false,
    });
  });

  it("never probes /v1/responses", async () => {
    const provider = new GPT4AllProvider({ baseUrl: "http://ds:4892/v1" });
    await expect(provider.checkResponsesApi()).resolves.toBe(false);
  });

  it("delegates checkProvider", async () => {
    modelsListMock.mockResolvedValueOnce({ data: [] });
    await expect(
      GPT4AllProvider.checkProvider({
        baseUrl: "http://localhost:4891/v1",
      })
    ).resolves.toBe(true);
  });

  it("delegates getProviderModels", async () => {
    modelsListMock.mockResolvedValueOnce({ data: [{ id: "m" }] });
    const out = await GPT4AllProvider.getProviderModels({
      baseUrl: "http://localhost:4891/v1",
    });
    expect(out[0].provider).toBe("gpt4all");
  });
});
