import { beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesUI } from "../../../../shared/capabilities-ui";
import { inferCapabilities, listModels } from "../models";

const { modelsListMock } = vi.hoisted(() => ({ modelsListMock: vi.fn() }));

vi.mock("openai", () => ({
  default: class MockOpenAI {
    models = { list: modelsListMock };
  },
}));

const BROAD = CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools;

describe("perplexity/models", () => {
  beforeEach(() => modelsListMock.mockReset());

  it("keeps the catalogue order and drops the zero timestamps", async () => {
    modelsListMock.mockResolvedValueOnce({
      data: [
        { id: "openai/gpt-6.2-sol", created: 0 },
        { id: "perplexity/sonar", created: 0 },
      ],
    });
    const out = await listModels({ baseUrl: "", apiKey: "sk" });
    expect(out.map((m) => m.id)).toEqual([
      "openai/gpt-6.2-sol",
      "perplexity/sonar",
    ]);
    expect(out[0]).not.toHaveProperty("created");
    expect(out[0].provider).toBe("perplexity");
  });

  it("leaves the models the Agent API cannot serve out of the list", async () => {
    modelsListMock.mockResolvedValueOnce({
      data: [
        { id: "openai/gpt-image-1" },
        { id: "openai/gpt-6.2-sol" },
        { id: "google/imagen-4" },
        { id: "perplexity/pplx-embed-v1-4b" },
        { id: "perplexity/some-new-chat-model" },
      ],
    });
    const out = await listModels({ baseUrl: "", apiKey: "sk" });
    expect(out.map((m) => m.id)).toEqual([
      "openai/gpt-6.2-sol",
      // an unknown hosted chat model is still offered
      "perplexity/some-new-chat-model",
    ]);
  });

  it("marks every model but Sonar as reasoning", async () => {
    modelsListMock.mockResolvedValueOnce({
      data: [{ id: "perplexity/kimi-k3" }, { id: "perplexity/sonar" }],
    });
    const out = await listModels({ baseUrl: "", apiKey: "sk" });
    expect(out.map((m) => m.reasoning)).toEqual([true, false]);
  });

  it("reads a routed id through its vendor's rules", () => {
    // text-only routed models never get Vision
    for (const id of [
      "xai/grok-code-fast-1",
      "xai/grok-4.7",
      "openai/o3-mini",
      "openai/o1-mini",
    ]) {
      expect(inferCapabilities(id) & CapabilitiesUI.Vision).toBe(0);
      expect(inferCapabilities(id) & CapabilitiesUI.Tools).toBeTruthy();
    }
    // the Agent API only chats: a non-chat model has nothing left
    for (const id of [
      "openai/gpt-image-1",
      "openai/dall-e-3",
      "xai/grok-imagine-image",
      "google/imagen-4",
      "google/gemini-embedding-001",
      "openai/text-embedding-3-large",
      "openai/gpt-4o-mini-tts",
      "openai/gpt-4o-transcribe",
      "openai/omni-moderation-latest",
      "openai/gpt-4o-realtime-preview",
      "openai/gpt-4o-audio-preview",
      "openai/sora-2",
      "openai/computer-use-preview",
      "google/veo-3",
      "google/lyria-2",
      "google/gemini-live-2.5-flash",
      "google/gemini-2.5-flash-live",
    ]) {
      expect(inferCapabilities(id)).toBe(0);
    }
    expect(inferCapabilities("xai/grok-2-vision")).toBe(
      CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools
    );
  });

  it("does not take an Object.prototype member for a routed vendor", () => {
    for (const id of ["constructor/x", "__proto__/x", "toString/x"]) {
      expect(inferCapabilities(id)).toBe(
        CapabilitiesUI.Chat | CapabilitiesUI.Tools
      );
    }
  });

  it("does not catch a chat id that only contains a short family name", () => {
    for (const id of ["perplexity/olive-chat", "perplexity/deliver-1"]) {
      expect(inferCapabilities(id) & CapabilitiesUI.Chat).toBeTruthy();
    }
  });

  it("gives Vision to the vision vendors' chat models, Sonar and Kimi K3", () => {
    for (const id of [
      "anthropic/claude-opus-5-5",
      "openai/gpt-6.2-sol",
      "google/gemini-3.8-flash",
      "perplexity/sonar",
      "perplexity/kimi-k3",
      "moonshotai/kimi-k3",
    ]) {
      expect(inferCapabilities(id)).toBe(BROAD);
    }
    for (const id of [
      "perplexity/nemotron-3.5-super-120b-a12b",
      "perplexity/deepseek-v4-pro-0813",
      "perplexity/glm-5.3",
      "z-ai/glm-5.3",
      "deepseek/deepseek-v4-pro",
      "openai/gpt-oss-120b",
    ]) {
      expect(inferCapabilities(id)).toBe(
        CapabilitiesUI.Chat | CapabilitiesUI.Tools
      );
    }
  });
});
