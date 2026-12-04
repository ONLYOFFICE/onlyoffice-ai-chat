import type { ThreadMessageLike } from "@assistant-ui/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { anthropicInfo } from "../info";
import { AnthropicProvider } from "../index";
import type { ReasoningLevel } from "../../../../shared/reasoning-level";

const { messagesCreateMock, modelsListMock } = vi.hoisted(() => ({
  messagesCreateMock: vi.fn(),
  modelsListMock: vi.fn(),
}));

vi.mock("@anthropic-ai/sdk", () => ({
  default: class MockAnthropic {
    messages = { create: messagesCreateMock };
    models = { list: modelsListMock };
  },
}));

async function* iter<T>(items: T[]) {
  for (const it of items) yield it;
}

async function drain<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const v of gen) out.push(v);
  return out;
}

const makeEv = <T extends object>(ev: T) => ev as unknown as never;

describe("AnthropicProvider", () => {
  beforeEach(() => {
    messagesCreateMock.mockReset();
    modelsListMock.mockReset();
  });

  describe("static identity", () => {
    it("returns the canonical name", () => {
      expect(AnthropicProvider.getName()).toBe(anthropicInfo.name);
    });
    it("returns the canonical baseUrl", () => {
      expect(AnthropicProvider.getBaseUrl()).toBe(anthropicInfo.baseUrl);
    });
  });

  describe("sendMessage", () => {
    it("continues a turn the API paused instead of ending the reply", async () => {
      const serverToolUse = {
        type: "server_tool_use",
        id: "srvtoolu_1",
        name: "code_execution",
        input: {},
      };
      messagesCreateMock
        .mockResolvedValueOnce(
          iter([
            makeEv({ type: "message_start", message: { role: "assistant" } }),
            makeEv({
              type: "content_block_start",
              content_block: serverToolUse,
            }),
            makeEv({
              type: "content_block_delta",
              delta: { type: "input_json_delta", partial_json: '{"code":"x"}' },
            }),
            makeEv({
              type: "message_delta",
              delta: {
                stop_reason: "pause_turn",
                container: { id: "container_1" },
              },
              usage: { input_tokens: 10, output_tokens: 5 },
            }),
            makeEv({ type: "message_stop" }),
          ])
        )
        .mockResolvedValueOnce(
          iter([
            makeEv({ type: "message_start", message: { role: "assistant" } }),
            makeEv({
              type: "content_block_start",
              content_block: {
                type: "code_execution_tool_result",
                tool_use_id: "srvtoolu_1",
                content: {
                  type: "code_execution_result",
                  stdout: "done",
                  stderr: "",
                  return_code: 0,
                  content: [],
                },
              },
            }),
            makeEv({
              type: "content_block_start",
              content_block: { type: "text", text: "All set." },
            }),
            makeEv({
              type: "message_delta",
              delta: { stop_reason: "end_turn" },
              usage: { input_tokens: 20, output_tokens: 7 },
            }),
            makeEv({ type: "message_stop" }),
          ])
        );
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      const frames = await drain(
        p.sendMessage({
          messages: [{ role: "user", content: "q" }],
          model: "claude-opus-4-6",
          systemPrompt: "",
          tools: [
            {
              name: "query",
              description: "query",
              inputSchema: { properties: {} },
              allowedCallers: ["direct", "programmatic"],
            },
          ],
        })
      );

      expect(messagesCreateMock).toHaveBeenCalledTimes(2);
      const second = messagesCreateMock.mock.calls[1][0] as {
        container?: string;
        messages: Array<{ role: string; content: unknown }>;
      };
      // the paused response goes back as it came, in its container
      expect(second.container).toBe("container_1");
      expect(second.messages).toHaveLength(2);
      expect(second.messages[1].role).toBe("assistant");
      expect(second.messages[1].content).toMatchObject([
        { ...serverToolUse, input: { code: "x" } },
      ]);

      // the paused round's usage is on the reply before the next one starts
      const carried = frames.find(
        (frame) => !("isEnd" in frame) && frame.metadata?.steps?.length === 1
      );
      expect(carried).toBeDefined();

      // one terminal frame, with the program finished in its own part
      const ends = frames.filter((frame) => "isEnd" in frame);
      expect(ends).toHaveLength(1);
      const reply = (ends[0] as { responseMessage: ThreadMessageLike })
        .responseMessage;
      expect(reply.content).toMatchObject([
        { type: "tool-call", toolCallId: "srvtoolu_1", result: "done" },
        { type: "text", text: "All set." },
      ]);
      expect(reply.metadata?.steps).toHaveLength(2);
    });

    it("ends a paused turn that brought nothing instead of resending it", async () => {
      messagesCreateMock.mockResolvedValue(
        iter([
          makeEv({ type: "message_start", message: { role: "assistant" } }),
          makeEv({
            type: "message_delta",
            delta: { stop_reason: "pause_turn" },
            usage: { input_tokens: 10, output_tokens: 0 },
          }),
          makeEv({ type: "message_stop" }),
        ])
      );
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      const frames = await drain(
        p.sendMessage({
          messages: [{ role: "user", content: "q" }],
          model: "claude-opus-4-6",
          systemPrompt: "",
        })
      );
      expect(messagesCreateMock).toHaveBeenCalledTimes(1);
      expect(frames.filter((frame) => "isEnd" in frame)).toHaveLength(1);
    });

    it("streams events and yields isEnd on message_stop", async () => {
      messagesCreateMock.mockResolvedValueOnce(
        iter([
          makeEv({ type: "message_start", message: { role: "assistant" } }),
          makeEv({
            type: "content_block_start",
            content_block: { type: "text", text: "hi" },
          }),
          makeEv({ type: "message_stop" }),
        ])
      );
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      const frames = await drain(
        p.sendMessage({
          messages: [{ role: "user", content: "q" }],
          model: "claude-3-opus",
          systemPrompt: "be nice",
        })
      );
      const last = frames[frames.length - 1] as {
        isEnd: true;
        responseMessage: ThreadMessageLike;
      };
      expect(last.isEnd).toBe(true);
    });

    it("enables thinking when withReasoning is set", async () => {
      messagesCreateMock.mockResolvedValueOnce(
        iter([makeEv({ type: "message_stop" })])
      );
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      await drain(
        p.sendMessage({
          messages: [],
          model: "claude-3-opus",
          systemPrompt: "",
          withReasoning: true,
        })
      );
      expect(messagesCreateMock.mock.calls[0]?.[0]?.thinking?.type).toBe(
        "enabled"
      );
    });

    describe("thinking per generation", () => {
      const thinkingFor = async (model: string, withReasoning: boolean) => {
        messagesCreateMock.mockResolvedValueOnce(
          iter([makeEv({ type: "message_stop" })])
        );
        const p = new AnthropicProvider({
          baseUrl: "https://api.anthropic.com",
          apiKey: "sk",
        });
        await drain(
          p.sendMessage({
            messages: [],
            model,
            systemPrompt: "",
            withReasoning,
          })
        );
        return messagesCreateMock.mock.calls.at(-1)?.[0]?.thinking;
      };

      it("uses manual extended thinking on 4.5 and earlier, omitted when off", async () => {
        expect(await thinkingFor("claude-sonnet-4-5-20250929", true)).toEqual({
          type: "enabled",
          budget_tokens: 10000,
        });
        expect(await thinkingFor("claude-sonnet-4-5-20250929", false)).toBe(
          undefined
        );
        expect(await thinkingFor("claude-opus-4-1", true)).toEqual({
          type: "enabled",
          budget_tokens: 10000,
        });
      });

      it("switches to adaptive thinking from 4.6 on", async () => {
        // `enabled` + budget is deprecated on 4.6 and a 400 from 4.7.
        expect(await thinkingFor("claude-sonnet-4-6", true)).toEqual({
          type: "adaptive",
        });
        expect(await thinkingFor("claude-opus-4-7", true)).toEqual({
          type: "adaptive",
        });
        expect(await thinkingFor("claude-sonnet-5", true)).toEqual({
          type: "adaptive",
        });
      });

      it("sends an explicit disabled on adaptive models when off", async () => {
        // Opus 5 and Sonnet 5 think by default — omitting the field would
        // leave them reasoning with the toggle off.
        expect(await thinkingFor("claude-sonnet-5", false)).toEqual({
          type: "disabled",
        });
        expect(await thinkingFor("claude-opus-5", false)).toEqual({
          type: "disabled",
        });
        expect(await thinkingFor("claude-sonnet-4-6", false)).toEqual({
          type: "disabled",
        });
      });

      it("never tries to switch Fable / Mythos, which reject both switches", async () => {
        // Off has no switch there: adaptive thinking at the standard depth.
        expect(await thinkingFor("claude-fable-5-1", false)).toEqual({
          type: "adaptive",
        });
        expect(await thinkingFor("claude-mythos-5-1", false)).toEqual({
          type: "adaptive",
        });
        expect(await thinkingFor("claude-fable-5-1", true)).toEqual({
          type: "adaptive",
        });
      });

      it("spells off as between_tools on Sonnet 5.5, which rejects disabled", async () => {
        expect(await thinkingFor("claude-sonnet-5-5", false)).toEqual({
          type: "between_tools",
        });
        expect(await thinkingFor("claude-sonnet-5-5", true)).toEqual({
          type: "adaptive",
        });
      });

      it("retries a between_tools 400 once with that spelling and remembers it", async () => {
        // The docs' table lags the API: a model it lists as taking
        // `disabled` may already demand `between_tools`. Use a model id no
        // other test touches — the answer is remembered module-wide.
        const model = "claude-sonnet-5-20260901";
        const rejection = Object.assign(new Error("400"), {
          status: 400,
          error: {
            type: "error",
            error: {
              type: "invalid_request_error",
              message:
                'To turn thinking off on this model, send "thinking": {"type": "between_tools"} instead of {"type": "disabled"}.',
            },
          },
        });
        messagesCreateMock
          .mockRejectedValueOnce(rejection)
          .mockResolvedValueOnce(iter([makeEv({ type: "message_stop" })]));
        const p = new AnthropicProvider({
          baseUrl: "https://api.anthropic.com",
          apiKey: "sk",
        });
        const frames = await drain(
          p.sendMessage({ messages: [], model, systemPrompt: "" })
        );
        expect(messagesCreateMock).toHaveBeenCalledTimes(2);
        expect(messagesCreateMock.mock.calls[0]?.[0]?.thinking).toEqual({
          type: "disabled",
        });
        expect(messagesCreateMock.mock.calls[1]?.[0]?.thinking).toEqual({
          type: "between_tools",
        });
        const last = frames.at(-1) as {
          responseMessage: { status?: { type: string } };
        };
        expect(last.responseMessage.status?.type).not.toBe("incomplete");

        // Remembered: the next round goes straight to between_tools.
        expect(await thinkingFor(model, false)).toEqual({
          type: "between_tools",
        });
      });

      it("retries a 400 to tool references once without them and remembers it", async () => {
        // A model id no other test touches: the answer is remembered
        // module-wide.
        const model = "claude-opus-5-5-20261101";
        const tools = [
          {
            name: "add_chart",
            description: "",
            inputSchema: {},
            deferLoading: true,
          },
        ];
        const messages = [
          {
            role: "assistant",
            content: [
              {
                type: "tool-call",
                toolCallId: "toolu_1",
                toolName: "open_document",
                args: {},
                argsText: "{}",
                result: "opened",
                artifact: { toolsAdded: ["add_chart"] },
              },
            ],
          },
        ] as unknown as ThreadMessageLike[];
        const resultOf = (call: number) =>
          messagesCreateMock.mock.calls[call]?.[0]?.messages[1].content[0]
            .content;
        messagesCreateMock
          .mockRejectedValueOnce(
            Object.assign(new Error("400"), {
              status: 400,
              error: { type: "error", error: { message: "invalid content" } },
            })
          )
          .mockImplementation(async () =>
            iter([makeEv({ type: "message_stop" })])
          );
        const p = new AnthropicProvider({
          baseUrl: "https://api.anthropic.com",
          apiKey: "sk",
        });
        const frames = await drain(
          p.sendMessage({ messages, model, systemPrompt: "", tools })
        );
        expect(messagesCreateMock).toHaveBeenCalledTimes(2);
        expect(resultOf(0)).toEqual([
          { type: "text", text: "opened" },
          { type: "tool_reference", tool_name: "add_chart" },
        ]);
        expect(JSON.stringify(resultOf(1))).not.toContain("tool_reference");
        const last = frames.at(-1) as {
          responseMessage: { status?: { type: string } };
        };
        expect(last.responseMessage.status?.type).not.toBe("incomplete");

        // Remembered: the next round sends none.
        await drain(
          p.sendMessage({ messages, model, systemPrompt: "", tools })
        );
        expect(messagesCreateMock).toHaveBeenCalledTimes(3);
        expect(JSON.stringify(resultOf(2))).not.toContain("tool_reference");
      });

      it("does not retry other 400s", async () => {
        messagesCreateMock.mockRejectedValueOnce(
          Object.assign(new Error("400"), {
            status: 400,
            error: {
              type: "error",
              error: { message: "max_tokens too large" },
            },
          })
        );
        const p = new AnthropicProvider({
          baseUrl: "https://api.anthropic.com",
          apiKey: "sk",
        });
        await drain(
          p.sendMessage({
            messages: [],
            model: "claude-opus-5",
            systemPrompt: "",
          })
        );
        expect(messagesCreateMock).toHaveBeenCalledTimes(1);
      });

      it("never sends disabled to Opus 5.5, which rejects it (bug 84082)", async () => {
        expect(await thinkingFor("claude-opus-5-5", false)).toEqual({
          type: "adaptive",
        });
        expect(await thinkingFor("claude-opus-5-5", true)).toEqual({
          type: "adaptive",
        });
      });
    });

    describe("thinking depth", () => {
      const fieldsFor = async (
        model: string,
        reasoningLevel: ReasoningLevel
      ) => {
        messagesCreateMock.mockResolvedValueOnce(
          iter([makeEv({ type: "message_stop" })])
        );
        const p = new AnthropicProvider({
          baseUrl: "https://api.anthropic.com",
          apiKey: "sk",
        });
        await drain(
          p.sendMessage({
            messages: [],
            model,
            systemPrompt: "",
            reasoningLevel,
          })
        );
        const body = messagesCreateMock.mock.calls.at(-1)?.[0] as Record<
          string,
          unknown
        >;
        return { thinking: body.thinking, output_config: body.output_config };
      };
      const maxTokensFor = async (
        args: { reasoningLevel?: ReasoningLevel; withReasoning?: boolean },
        model = "claude-sonnet-4-5-20250929"
      ) => {
        messagesCreateMock.mockResolvedValueOnce(
          iter([makeEv({ type: "message_stop" })])
        );
        const p = new AnthropicProvider({
          baseUrl: "https://api.anthropic.com",
          apiKey: "sk",
        });
        await drain(
          p.sendMessage({ messages: [], model, systemPrompt: "", ...args })
        );
        return (
          messagesCreateMock.mock.calls.at(-1)?.[0] as { max_tokens: number }
        ).max_tokens;
      };

      it("keys max_tokens on the effective level, not the legacy boolean", async () => {
        expect(await maxTokensFor({ reasoningLevel: "high" })).toBe(32000);
        expect(
          await maxTokensFor({ reasoningLevel: "off", withReasoning: true })
        ).toBe(30000);
        // Fable still thinks with the toggle off, so it keeps the headroom.
        expect(
          await maxTokensFor({ reasoningLevel: "off" }, "claude-fable-5-1")
        ).toBe(32000);
      });

      it("sends output_config.effort alongside adaptive thinking on 4.6+", async () => {
        expect(await fieldsFor("claude-sonnet-4-6", "low")).toEqual({
          thinking: { type: "adaptive" },
          output_config: { effort: "low" },
        });
        expect(await fieldsFor("claude-opus-5", "max")).toEqual({
          thinking: { type: "adaptive" },
          output_config: { effort: "max" },
        });
        expect(await fieldsFor("claude-fable-5-1", "high")).toEqual({
          thinking: { type: "adaptive" },
          output_config: { effort: "high" },
        });
        // Fable cannot stop: a stored off is the lowest depth.
        expect(await fieldsFor("claude-fable-5-1", "off")).toEqual({
          thinking: { type: "adaptive" },
          output_config: { effort: "low" },
        });
      });

      it("scales the manual budget on 4.5 and earlier, never sending effort", async () => {
        expect(await fieldsFor("claude-sonnet-4-5-20250929", "low")).toEqual({
          thinking: { type: "enabled", budget_tokens: 4000 },
          output_config: undefined,
        });
        expect(await fieldsFor("claude-opus-4-1", "max")).toEqual({
          thinking: { type: "enabled", budget_tokens: 28000 },
          output_config: undefined,
        });
      });

      it("prefers the level over the legacy boolean when both are set", async () => {
        messagesCreateMock.mockResolvedValueOnce(
          iter([makeEv({ type: "message_stop" })])
        );
        const p = new AnthropicProvider({
          baseUrl: "https://api.anthropic.com",
          apiKey: "sk",
        });
        await drain(
          p.sendMessage({
            messages: [],
            model: "claude-sonnet-5",
            systemPrompt: "",
            withReasoning: true,
            reasoningLevel: "off",
          })
        );
        expect(messagesCreateMock.mock.calls.at(-1)?.[0]?.thinking).toEqual({
          type: "disabled",
        });
      });
    });

    it("raises max_tokens above the plain cap when thinking is enabled", async () => {
      messagesCreateMock.mockResolvedValueOnce(
        iter([makeEv({ type: "message_stop" })])
      );
      messagesCreateMock.mockResolvedValueOnce(
        iter([makeEv({ type: "message_stop" })])
      );
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      await drain(
        p.sendMessage({
          messages: [],
          model: "claude-sonnet-4-5",
          systemPrompt: "",
        })
      );
      await drain(
        p.sendMessage({
          messages: [],
          model: "claude-sonnet-4-5",
          systemPrompt: "",
          withReasoning: true,
        })
      );
      const plain = messagesCreateMock.mock.calls[0]?.[0];
      const thinking = messagesCreateMock.mock.calls[1]?.[0];
      // Thinking consumes max_tokens, so the cap must GROW when it's on
      // and keep the visible reply's headroom above the thinking budget.
      expect(thinking.max_tokens).toBeGreaterThan(plain.max_tokens);
      expect(thinking.max_tokens - thinking.thinking.budget_tokens).toBe(22000);
    });

    it("keeps parallel tool use disabled unless the engine asks for it", async () => {
      messagesCreateMock
        .mockResolvedValueOnce(iter([makeEv({ type: "message_stop" })]))
        .mockResolvedValueOnce(iter([makeEv({ type: "message_stop" })]));
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      const tools = [{ name: "t", description: "d", inputSchema: {} }];
      await drain(
        p.sendMessage({
          messages: [],
          model: "claude-3-opus",
          systemPrompt: "",
          tools,
        })
      );
      await drain(
        p.sendMessage({
          messages: [],
          model: "claude-3-opus",
          systemPrompt: "",
          tools,
          parallelToolCalls: true,
        })
      );
      expect(messagesCreateMock.mock.calls[0]?.[0]?.tool_choice).toEqual({
        disable_parallel_tool_use: true,
        type: "auto",
      });
      expect(messagesCreateMock.mock.calls[1]?.[0]?.tool_choice).toEqual({
        disable_parallel_tool_use: false,
        type: "auto",
      });
    });

    it("attaches tools with auto tool_choice", async () => {
      messagesCreateMock.mockResolvedValueOnce(
        iter([makeEv({ type: "message_stop" })])
      );
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      await drain(
        p.sendMessage({
          messages: [],
          model: "claude-3-opus",
          systemPrompt: "",
          tools: [{ name: "t", description: "d", inputSchema: {} }],
        })
      );
      expect(messagesCreateMock.mock.calls[0]?.[0]?.tool_choice?.type).toBe(
        "auto"
      );
    });

    it("yields cancelled on abort", async () => {
      const err = new Error("abort");
      err.name = "AbortError";
      messagesCreateMock.mockRejectedValueOnce(err);
      const ac = new AbortController();
      ac.abort();
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      const frames = await drain(
        p.sendMessage({
          messages: [],
          model: "claude-3-opus",
          systemPrompt: "",
          signal: ac.signal,
        })
      );
      const last = frames[frames.length - 1] as {
        responseMessage: { status: { reason: string } };
      };
      expect(last.responseMessage.status.reason).toBe("cancelled");
    });

    it("yields error when SDK throws", async () => {
      messagesCreateMock.mockRejectedValueOnce(new Error("boom"));
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      const frames = await drain(
        p.sendMessage({
          messages: [],
          model: "claude-3-opus",
          systemPrompt: "",
        })
      );
      const last = frames[frames.length - 1] as {
        responseMessage: { status: { reason: string } };
      };
      expect(last.responseMessage.status.reason).toBe("error");
    });
  });

  describe("sendMessageSync", () => {
    it("concatenates text blocks from the response", async () => {
      messagesCreateMock.mockResolvedValueOnce({
        content: [
          { type: "text", text: "hello" },
          { type: "text", text: " world" },
        ],
      });
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      const text = await p.sendMessageSync({
        messages: [],
        model: "claude",
        systemPrompt: "",
      });
      expect(text).toBe("hello world");
    });

    it("rethrows when SDK throws", async () => {
      messagesCreateMock.mockRejectedValueOnce(new Error("x"));
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      await expect(
        p.sendMessageSync({
          messages: [],
          model: "claude",
          systemPrompt: "",
        })
      ).rejects.toThrow("x");
    });

    it("enables thinking when withReasoning is set", async () => {
      messagesCreateMock.mockResolvedValueOnce({
        content: [{ type: "text", text: "hi" }],
      });
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      await p.sendMessageSync({
        messages: [],
        model: "claude",
        systemPrompt: "",
        withReasoning: true,
      });
      expect(messagesCreateMock.mock.calls[0]?.[0]?.thinking?.type).toBe(
        "enabled"
      );
    });

    it("raises max_tokens above the plain cap when thinking is enabled", async () => {
      messagesCreateMock.mockResolvedValue({
        content: [{ type: "text", text: "hi" }],
      });
      const p = new AnthropicProvider({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      await p.sendMessageSync({
        messages: [],
        model: "claude",
        systemPrompt: "",
      });
      await p.sendMessageSync({
        messages: [],
        model: "claude",
        systemPrompt: "",
        withReasoning: true,
      });
      const plain = messagesCreateMock.mock.calls[0]?.[0];
      const thinking = messagesCreateMock.mock.calls[1]?.[0];
      expect(thinking.max_tokens).toBeGreaterThan(plain.max_tokens);
      expect(
        thinking.max_tokens - thinking.thinking.budget_tokens
      ).toBeGreaterThan(plain.max_tokens);
    });
  });

  describe("static checkProvider", () => {
    it("returns true on success", async () => {
      modelsListMock.mockResolvedValueOnce({ data: [] });
      await expect(
        AnthropicProvider.checkProvider({
          baseUrl: "https://api.anthropic.com",
          apiKey: "sk",
        })
      ).resolves.toBe(true);
    });

    it("maps 401 to invalidKey", async () => {
      modelsListMock.mockRejectedValueOnce({
        status: 401,
        error: { error: { message: "bad key" } },
      });
      const out = await AnthropicProvider.checkProvider({
        baseUrl: "https://x",
        apiKey: "sk",
      });
      expect(out).toEqual({ field: "key", message: "bad key" });
    });

    it("maps 404 to invalidUrl", async () => {
      modelsListMock.mockRejectedValueOnce({ status: 404 });
      const out = await AnthropicProvider.checkProvider({
        baseUrl: "https://x",
        apiKey: "sk",
      });
      expect(out).toEqual({ field: "url", message: "Invalid URL" });
    });

    it("maps network error (cause) to invalidUrl", async () => {
      modelsListMock.mockRejectedValueOnce({ cause: new Error("net") });
      const out = await AnthropicProvider.checkProvider({
        baseUrl: "https://x",
        apiKey: "sk",
      });
      expect(out).toEqual({ field: "url", message: "Invalid URL" });
    });

    it("maps generic error without key to emptyKey", async () => {
      modelsListMock.mockRejectedValueOnce({ status: 500 });
      const out = await AnthropicProvider.checkProvider({
        baseUrl: "https://x",
      });
      expect(out).toEqual({ field: "key", message: "Empty key" });
    });
  });

  describe("static getProviderModels", () => {
    it("delegates to listModels", async () => {
      modelsListMock.mockResolvedValueOnce({
        data: [{ id: "claude-3", display_name: "C3" }],
      });
      const out = await AnthropicProvider.getProviderModels({
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk",
      });
      expect(out[0]).toMatchObject({
        id: "claude-3",
        name: "C3",
        provider: "anthropic",
      });
    });
  });
});

describe("AnthropicProvider prompt caching", () => {
  const EPHEMERAL = { type: "ephemeral" };

  beforeEach(() => {
    messagesCreateMock.mockReset();
  });

  it("marks the tools, the system prompt and the last message of a chat round", async () => {
    messagesCreateMock.mockResolvedValueOnce(
      iter([makeEv({ type: "message_stop" })])
    );
    const p = new AnthropicProvider({
      baseUrl: "https://api.anthropic.com",
      apiKey: "sk",
    });
    await drain(
      p.sendMessage({
        messages: [
          { role: "user", content: "one" },
          { role: "assistant", content: "two" },
          { role: "user", content: "three" },
        ],
        model: "claude-3-opus",
        systemPrompt: "rules",
        tools: [
          { name: "a", description: "d", inputSchema: {} },
          { name: "b", description: "d", inputSchema: {} },
        ],
      })
    );
    const payload = messagesCreateMock.mock.calls[0]?.[0];
    expect(payload.system).toEqual([
      { type: "text", text: "rules", cache_control: EPHEMERAL },
    ]);
    expect(payload.tools[0]).not.toHaveProperty("cache_control");
    expect(payload.tools[1]).toHaveProperty("cache_control", EPHEMERAL);
    expect(payload.messages[0]).toEqual({ role: "user", content: "one" });
    expect(payload.messages[2]).toEqual({
      role: "user",
      content: [{ type: "text", text: "three", cache_control: EPHEMERAL }],
    });
  });

  it("marks only the system prompt of a one-shot call", async () => {
    messagesCreateMock.mockResolvedValueOnce({
      content: [{ type: "text", text: "t" }],
    });
    const p = new AnthropicProvider({
      baseUrl: "https://api.anthropic.com",
      apiKey: "sk",
    });
    await expect(
      p.sendMessageSync({
        messages: [{ role: "user", content: "q" }],
        model: "claude-3-opus",
        systemPrompt: "summarise",
      })
    ).resolves.toBe("t");
    const payload = messagesCreateMock.mock.calls[0]?.[0];
    expect(payload.system).toEqual([
      { type: "text", text: "summarise", cache_control: EPHEMERAL },
    ]);
    expect(payload.messages[0]).toEqual({ role: "user", content: "q" });
  });

  it("keeps an empty system prompt as the empty string", async () => {
    messagesCreateMock.mockResolvedValueOnce(
      iter([makeEv({ type: "message_stop" })])
    );
    const p = new AnthropicProvider({
      baseUrl: "https://api.anthropic.com",
      apiKey: "sk",
    });
    await drain(
      p.sendMessage({ messages: [], model: "claude-3-opus", systemPrompt: "" })
    );
    expect(messagesCreateMock.mock.calls[0]?.[0]?.system).toBe("");
  });
});
