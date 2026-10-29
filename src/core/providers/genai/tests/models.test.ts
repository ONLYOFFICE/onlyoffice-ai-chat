import { beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesUI } from "../../../../shared/capabilities-ui";
import { orderModels } from "../../../../ui/components/model-config-cards/model-order";
import {
  inferCapabilities,
  isImageModel,
  isNonChatModel,
  listModels,
} from "../models";

const CHAT = CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools;

/**
 * A representative Gemini catalogue as `models.list` returns it (ids and
 * `supportedGenerationMethods` as of the 83730 reopen), in the server's
 * order. Only `name`, `displayName` and the methods matter here.
 */
const TYPICAL_CATALOGUE = [
  {
    name: "models/antigravity-preview-05-2026",
    displayName: "Antigravity Agent Preview",
    supportedGenerationMethods: ["generateContent", "countTokens"],
  },
  {
    name: "models/aqa",
    displayName: "Model that performs Attributed Question Answering.",
    supportedGenerationMethods: ["generateAnswer"],
  },
  {
    name: "models/gemini-2.5-flash-preview-tts",
    displayName: "Gemini 2.5 Flash Preview TTS",
    supportedGenerationMethods: ["countTokens", "generateContent"],
  },
  {
    name: "models/gemini-live-2.5-flash-preview",
    displayName: "Gemini Live 2.5 Flash Preview",
    supportedGenerationMethods: ["bidiGenerateContent", "countTokens"],
  },
  {
    name: "models/gemini-2.5-flash-native-audio-preview-09-2025",
    displayName: "Gemini 2.5 Flash Native Audio Preview 09-2025",
    supportedGenerationMethods: ["countTokens", "bidiGenerateContent"],
  },
  {
    name: "models/gemini-embedding-001",
    displayName: "Gemini Embedding 001",
    supportedGenerationMethods: ["embedContent", "countTextTokens"],
  },
  {
    name: "models/imagen-4.0-generate-001",
    displayName: "Imagen 4",
    supportedGenerationMethods: ["predict"],
  },
  {
    name: "models/veo-3.0-generate-001",
    displayName: "Veo 3",
    supportedGenerationMethods: ["predictLongRunning"],
  },
  {
    name: "models/gemini-2.5-flash-image",
    displayName: "Nano Banana",
    supportedGenerationMethods: ["generateContent", "countTokens"],
  },
  {
    name: "models/nano-banana-pro-preview",
    displayName: "Nano Banana Pro Preview",
    supportedGenerationMethods: ["generateContent", "countTokens"],
  },
  {
    name: "models/learnlm-2.0-flash-experimental",
    displayName: "LearnLM 2.0 Flash Experimental",
    supportedGenerationMethods: ["generateContent", "countTokens"],
  },
  {
    name: "models/gemini-2.5-computer-use-preview-10-2025",
    displayName: "Gemini 2.5 Computer Use Preview 10-2025",
    supportedGenerationMethods: ["generateContent", "countTokens"],
  },
  {
    name: "models/gemini-robotics-er-1.5-preview",
    displayName: "Gemini Robotics-ER 1.5 Preview",
    supportedGenerationMethods: ["generateContent", "countTokens"],
  },
  {
    name: "models/gemini-2.5-pro",
    displayName: "Gemini 2.5 Pro",
    supportedGenerationMethods: [
      "generateContent",
      "countTokens",
      "createCachedContent",
      "batchGenerateContent",
    ],
  },
  {
    name: "models/gemini-2.5-flash",
    displayName: "Gemini 2.5 Flash",
    supportedGenerationMethods: [
      "generateContent",
      "countTokens",
      "createCachedContent",
      "batchGenerateContent",
    ],
  },
  {
    name: "models/gemini-2.0-flash",
    displayName: "Gemini 2.0 Flash",
    supportedGenerationMethods: [
      "generateContent",
      "countTokens",
      "createCachedContent",
      "batchGenerateContent",
    ],
  },
  {
    name: "models/gemini-3-pro-preview",
    displayName: "Gemini 3 Pro Preview",
    supportedGenerationMethods: [
      "generateContent",
      "countTokens",
      "createCachedContent",
      "batchGenerateContent",
    ],
  },
  {
    name: "models/gemma-3-27b-it",
    displayName: "Gemma 3 27B",
    supportedGenerationMethods: ["generateContent", "countTokens"],
  },
];

/** The rule `useModelForm` applies to pick the default model. */
const pickDefault = <T extends { capabilities?: number }>(ordered: T[]) =>
  ordered.find(
    (m) =>
      m.capabilities === undefined ||
      (m.capabilities & CapabilitiesUI.Chat) !== 0
  ) ?? ordered[0];

const { pagerPageMock, pagerHasNextMock, pagerNextPageMock, modelsListMock } =
  vi.hoisted(() => ({
    pagerPageMock: vi.fn(),
    pagerHasNextMock: vi.fn(),
    pagerNextPageMock: vi.fn(),
    modelsListMock: vi.fn(),
  }));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGenAI {
    models = { list: modelsListMock };
  },
  ThinkingLevel: { THINKING_LEVEL_UNSPECIFIED: "unspecified" },
}));

describe("genai/models/inferCapabilities", () => {
  it("marks embedContent models as Embeddings", () => {
    expect(inferCapabilities(["embedContent"])).toBe(CapabilitiesUI.Embeddings);
  });

  it("defaults to Chat + Vision + Tools", () => {
    expect(inferCapabilities(["generateContent"])).toBe(
      CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools
    );
  });

  it("handles empty methods", () => {
    expect(inferCapabilities([])).toBe(
      CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools
    );
  });

  it("marks Imagen models as Image via their predict method", () => {
    expect(inferCapabilities(["predict"])).toBe(CapabilitiesUI.Image);
    expect(inferCapabilities(["predictLongRunning"])).toBe(
      CapabilitiesUI.Image
    );
  });

  it("marks Gemini-native image models as Image via the model id", () => {
    // Nano Banana advertises plain `generateContent`, so only the id
    // separates it from a chat model.
    expect(
      inferCapabilities(["generateContent"], "gemini-2.5-flash-image")
    ).toBe(CapabilitiesUI.Image);
    expect(
      inferCapabilities(["generateContent"], "gemini-3-pro-image-preview")
    ).toBe(CapabilitiesUI.Image);
  });

  it("keeps ordinary Gemini models on the chat default", () => {
    expect(inferCapabilities(["generateContent"], "gemini-2.5-pro")).toBe(
      CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools
    );
  });

  it("prefers Embeddings over the image id heuristic", () => {
    expect(inferCapabilities(["embedContent"], "some-image-embedder")).toBe(
      CapabilitiesUI.Embeddings
    );
  });

  it("marks standalone Nano Banana ids as Image", () => {
    expect(
      inferCapabilities(["generateContent"], "nano-banana-pro-preview")
    ).toBe(CapabilitiesUI.Image);
  });

  it("gives the agent preview from the 83730 reopen no Chat bit", () => {
    // The screenshot's default: it advertises generateContent but rejects
    // a system instruction ("Developer instruction is not enabled").
    expect(
      inferCapabilities(
        ["generateContent", "countTokens"],
        "antigravity-preview-05-2026"
      )
    ).toBe(CapabilitiesUI.None);
  });

  it("gives models without generateContent no Chat bit", () => {
    expect(inferCapabilities(["generateAnswer"], "aqa")).toBe(
      CapabilitiesUI.None
    );
    expect(
      inferCapabilities(
        ["bidiGenerateContent", "countTokens"],
        "gemini-2.5-flash-native-audio-preview-09-2025"
      )
    ).toBe(CapabilitiesUI.None);
    expect(inferCapabilities(["countTokens"], "gemini-x-preview")).toBe(
      CapabilitiesUI.None
    );
  });

  it("keeps TTS / Live / tutoring / task-specific families out of chat", () => {
    for (const id of [
      "gemini-2.5-flash-preview-tts",
      "gemini-2.5-pro-preview-tts",
      "gemini-live-2.5-flash-preview",
      "gemini-2.0-flash-live-001",
      "learnlm-2.0-flash-experimental",
      "gemini-2.5-computer-use-preview-10-2025",
      "gemini-robotics-er-1.5-preview",
      "deep-research-pro-preview",
    ]) {
      expect(
        inferCapabilities(["generateContent", "countTokens"], id),
        id
      ).toBe(CapabilitiesUI.None);
    }
  });

  it("keeps Gemini and Gemma chat models on the chat default", () => {
    for (const id of [
      "gemini-2.0-flash",
      "gemini-2.5-flash-lite",
      "gemini-3-pro-preview",
      "gemma-3-27b-it",
    ]) {
      expect(
        inferCapabilities(["generateContent", "countTokens"], id),
        id
      ).toBe(CHAT);
    }
  });
});

describe("genai/models/isNonChatModel", () => {
  it("matches non-chat families case-insensitively", () => {
    expect(isNonChatModel("Antigravity-Preview-05-2026")).toBe(true);
    expect(isNonChatModel("GEMINI-2.5-FLASH-PREVIEW-TTS")).toBe(true);
  });

  it("rejects chat model ids", () => {
    expect(isNonChatModel("gemini-2.5-pro")).toBe(false);
    expect(isNonChatModel("gemma-3n-e4b-it")).toBe(false);
  });
});

describe("genai/models/isImageModel", () => {
  it("matches Imagen and Gemini image ids, case-insensitively", () => {
    expect(isImageModel("imagen-4.0-generate-001")).toBe(true);
    expect(isImageModel("GEMINI-2.5-FLASH-IMAGE")).toBe(true);
  });

  it("rejects chat model ids", () => {
    expect(isImageModel("gemini-2.5-pro")).toBe(false);
  });
});

describe("genai/models/listModels", () => {
  beforeEach(() => {
    pagerPageMock.mockReset();
    pagerHasNextMock.mockReset();
    pagerNextPageMock.mockReset();
    modelsListMock.mockReset();
  });

  it("walks all pages and projects each model", async () => {
    modelsListMock.mockResolvedValueOnce({
      get page() {
        return Promise.resolve([
          { name: "models/m-1", displayName: "M1" },
          {
            name: "models/m-embed",
            displayName: "M Embed",
            supportedGenerationMethods: ["embedContent"],
          },
        ]);
      },
      hasNextPage: pagerHasNextMock,
      nextPage: pagerNextPageMock,
    });
    pagerHasNextMock.mockReturnValueOnce(false);

    const out = await listModels({
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "sk",
    });
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: "m-1", name: "M1", provider: "genai" });
    expect(out[1].capabilities).toBe(CapabilitiesUI.Embeddings);
  });

  it("lands the form's default on a Gemini chat model for a typical catalogue (Bug 83730)", async () => {
    modelsListMock.mockResolvedValueOnce({
      get page() {
        return Promise.resolve(TYPICAL_CATALOGUE);
      },
      hasNextPage: () => false,
      nextPage: pagerNextPageMock,
    });

    const out = await listModels({ baseUrl: "https://g", apiKey: "sk" });
    const ordered = orderModels(out, "genai");

    // Alphabetical by display name, so the agent preview tops the picker —
    // the default must skip it and every other non-chat entry.
    expect(ordered[0].id).toBe("antigravity-preview-05-2026");
    expect(pickDefault(ordered)?.id).toBe("gemini-2.0-flash");

    const chat = out
      .filter((m) => ((m.capabilities ?? 0) & CapabilitiesUI.Chat) !== 0)
      .map((m) => m.id)
      .sort();
    expect(chat).toEqual([
      "gemini-2.0-flash",
      "gemini-2.5-flash",
      "gemini-2.5-pro",
      "gemini-3-pro-preview",
      "gemma-3-27b-it",
    ]);
  });

  it("stops when hasNextPage reports false", async () => {
    modelsListMock.mockResolvedValueOnce({
      get page() {
        return Promise.resolve([{ name: "models/only" }]);
      },
      hasNextPage: () => false,
      nextPage: pagerNextPageMock,
    });
    await listModels({ baseUrl: "https://x", apiKey: "sk" });
    expect(pagerNextPageMock).not.toHaveBeenCalled();
  });
});
