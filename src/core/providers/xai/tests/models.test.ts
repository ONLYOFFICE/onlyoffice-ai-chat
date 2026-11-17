import { beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesUI } from "../../../../shared/capabilities-ui";
import { orderModels } from "../../../../ui/components/model-config-cards/model-order";
import { inferCapabilities, listModels } from "../models";

const { modelsListMock } = vi.hoisted(() => ({ modelsListMock: vi.fn() }));

vi.mock("openai", () => ({
  default: class MockOpenAI {
    models = { list: modelsListMock };
  },
}));

describe("xai/models/inferCapabilities", () => {
  it("flags vision models as Chat + Vision", () => {
    expect(inferCapabilities("grok-vision-beta")).toBe(
      CapabilitiesUI.Chat | CapabilitiesUI.Vision
    );
  });
  it("flags image models as Image", () => {
    expect(inferCapabilities("grok-image")).toBe(CapabilitiesUI.Image);
  });
  it("flags imagine/video generation models as Image, never Chat (Bug 83730)", () => {
    expect(inferCapabilities("grok-imagine-video-1.5")).toBe(
      CapabilitiesUI.Image
    );
    expect(inferCapabilities("grok-imagine")).toBe(CapabilitiesUI.Image);
  });
  it("flags the image generation family as Image, never Chat", () => {
    expect(inferCapabilities("grok-imagine-image")).toBe(CapabilitiesUI.Image);
    expect(inferCapabilities("grok-2-image-1212")).toBe(CapabilitiesUI.Image);
  });
  it("defaults to Chat only", () => {
    expect(inferCapabilities("grok-beta")).toBe(CapabilitiesUI.Chat);
    expect(inferCapabilities("grok-4-1-fast-non-reasoning")).toBe(
      CapabilitiesUI.Chat
    );
    expect(inferCapabilities("grok-code-fast-1")).toBe(CapabilitiesUI.Chat);
  });
});

describe("xai/models/listModels", () => {
  beforeEach(() => modelsListMock.mockReset());

  it("reverses model order and flags reasoning ids", async () => {
    modelsListMock.mockResolvedValueOnce({
      data: [{ id: "grok-reasoning-beta" }, { id: "grok-beta" }],
    });
    const out = await listModels({ baseUrl: "https://x", apiKey: "sk" });
    expect(out.map((m) => m.id)).toEqual(["grok-beta", "grok-reasoning-beta"]);
    expect(out[1].reasoning).toBe(true);
  });

  it("never lets a generation-only model top the chat default (Bug 83730)", async () => {
    // xAI's /v1/models, oldest first, with the generation family newest.
    modelsListMock.mockResolvedValueOnce({
      data: [
        { id: "grok-3-mini", created: 1_744_000_000 },
        { id: "grok-3", created: 1_744_000_000 },
        { id: "grok-code-fast-1", created: 1_756_000_000 },
        { id: "grok-4-1-fast-non-reasoning", created: 1_763_000_000 },
        { id: "grok-2-image-1212", created: 1_734_000_000 },
        { id: "grok-imagine-image", created: 1_770_000_000 },
        { id: "grok-imagine-video-1.5", created: 1_771_000_000 },
      ],
    });
    const out = await listModels({ baseUrl: "https://x", apiKey: "sk" });
    const ordered = orderModels(out, "xai");

    expect(ordered[0].id).toBe("grok-imagine-video-1.5");
    const first = ordered.find(
      (m) => ((m.capabilities ?? 0) & CapabilitiesUI.Chat) !== 0
    );
    expect(first?.id).toBe("grok-4-1-fast-non-reasoning");
  });
});
