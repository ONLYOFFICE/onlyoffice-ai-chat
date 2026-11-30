import { beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesUI } from "../../../../shared/capabilities-ui";
import { listModels } from "../models";

const { modelsListMock } = vi.hoisted(() => ({ modelsListMock: vi.fn() }));

vi.mock("openai", () => ({
  default: class MockOpenAI {
    models = { list: modelsListMock };
  },
}));

describe("onlyoffice/models/listModels", () => {
  beforeEach(() => modelsListMock.mockReset());

  it("returns every model with the broad default capability mask", async () => {
    modelsListMock.mockResolvedValueOnce({
      data: [{ id: "m1" }, { id: "m2" }, { id: "m3" }],
    });
    const out = await listModels({
      baseUrl: "https://internal-llm",
      apiKey: "k",
    });
    expect(out).toHaveLength(3);
    for (const m of out) {
      expect(m.provider).toBe("onlyoffice");
      expect(m.capabilities).toBe(
        CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools
      );
    }
  });

  it("carries the route's context_length as contextWindow", async () => {
    modelsListMock.mockResolvedValueOnce({
      data: [{ id: "a", context_length: 200000 }, { id: "b" }],
    });
    const out = await listModels({
      baseUrl: "https://internal-llm",
      apiKey: "k",
    });
    expect(out.map((m) => m.contextWindow)).toEqual([200000, undefined]);
  });

  it("reads OpenRouter's reasoning object off each entry", async () => {
    modelsListMock.mockResolvedValueOnce({
      data: [
        {
          id: "anthropic/claude-sonnet-5",
          reasoning: {
            mandatory: false,
            supported_efforts: ["max", "high", "medium", "low"],
            default_effort: "high",
          },
        },
        { id: "openai/gpt-4o", reasoning: null },
        { id: "legacy" },
      ],
    });
    const out = await listModels({ baseUrl: "https://internal", apiKey: "k" });
    expect(out[0].reasoning).toBe(true);
    expect(out[0].reasoningSupport).toEqual({
      thinks: true,
      canDisable: true,
      depths: ["low", "medium", "high", "max"],
      defaultDepth: "high",
    });
    expect(out[1].reasoning).toBe(false);
    expect(out[1].reasoningSupport?.thinks).toBe(false);
    expect(out[2].reasoning).toBeUndefined();
    expect(out[2].reasoningSupport).toBeUndefined();
  });

  it("drops the Vision bit where the entry lists no image input", async () => {
    modelsListMock.mockResolvedValueOnce({
      data: [
        { id: "text-only", architecture: { input_modalities: ["text"] } },
        {
          id: "sees",
          architecture: { input_modalities: ["text", "image"] },
        },
        { id: "legacy-text", architecture: { modality: "text->text" } },
        { id: "legacy-sees", architecture: { modality: "text+image->text" } },
        { id: "video", architecture: { input_modalities: ["text", "video"] } },
        { id: "unstated", architecture: {} },
      ],
    });
    const out = await listModels({ baseUrl: "https://internal", apiKey: "k" });
    const sees = (id: string) =>
      ((out.find((m) => m.id === id)?.capabilities ?? 0) &
        CapabilitiesUI.Vision) !==
      0;

    expect(sees("text-only")).toBe(false);
    expect(sees("legacy-text")).toBe(false);
    expect(sees("sees")).toBe(true);
    expect(sees("legacy-sees")).toBe(true);
    expect(sees("video")).toBe(true);
    expect(sees("unstated")).toBe(true);
    // nothing but Vision is taken away
    expect(out[0].capabilities).toBe(
      CapabilitiesUI.Chat | CapabilitiesUI.Tools
    );
  });
});
