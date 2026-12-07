import type { ThreadMessageLike } from "@assistant-ui/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesUI } from "../../../../shared/capabilities-ui";
import type { SendMessageResult } from "../../../../shared/send-message-args";
import {
  IMAGE_NOT_SHOWN_TEXT,
  IMAGE_REFUSAL_TTL_MS,
  isImageInputRefusal,
  resetImageRefusingRoutes,
  takesImages,
  withImageInputFallback,
  withoutImages,
} from "../without-images";

afterEach(() => resetImageRefusingRoutes());

const preview = JSON.stringify({
  content: [
    { type: "text", text: "Preview rendered: 1 page(s)." },
    { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" },
  ],
  isError: false,
});

describe("takesImages", () => {
  const noVision = CapabilitiesUI.Chat | CapabilitiesUI.Tools;

  it("follows the Vision bit of a catalogue provider", () => {
    for (const providerType of ["openrouter", "onlyoffice"]) {
      expect(takesImages({ providerType, capabilities: noVision })).toBe(false);
      expect(
        takesImages({
          providerType,
          capabilities: noVision | CapabilitiesUI.Vision,
        })
      ).toBe(true);
    }
  });

  it("sends images where the bit is guessed from the model id", () => {
    // xAI `grok-4`, Groq llama-4-scout, `mistral-small`: no "vision" in the
    // id, so no Vision bit, yet the models take images.
    for (const providerType of ["xai", "groq", "together", "mistral"]) {
      expect(takesImages({ providerType, capabilities: noVision })).toBe(true);
    }
  });

  it("follows the Vision bit of an External profile based on a catalogue provider", () => {
    for (const basedOn of ["openrouter", "onlyoffice"] as const) {
      expect(
        takesImages({
          providerType: "external",
          basedOn: basedOn as "openrouter",
          capabilities: noVision,
        })
      ).toBe(false);
    }
    expect(
      takesImages({
        providerType: "external",
        basedOn: "openai",
        capabilities: noVision,
      })
    ).toBe(true);
  });

  it("sends images to a profile with no capabilities recorded", () => {
    for (const capabilities of [undefined, null, CapabilitiesUI.None]) {
      expect(
        takesImages({
          providerType: "openrouter",
          capabilities: capabilities as number | undefined,
        })
      ).toBe(true);
    }
  });
});

describe("withoutImages", () => {
  it("replaces images of tool results and user messages with a note", () => {
    const messages: ThreadMessageLike[] = [
      {
        role: "user",
        content: [
          { type: "text", text: "what is on it?" },
          { type: "image", image: "data:image/png;base64,iVBORw0KGgo=" },
        ],
      },
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "c1",
            toolName: "preview",
            args: {},
            argsText: "{}",
            result: preview,
          },
        ],
      },
    ];

    const out = withoutImages(messages);

    expect(out[0].content).toEqual([
      { type: "text", text: "what is on it?" },
      { type: "text", text: IMAGE_NOT_SHOWN_TEXT },
    ]);
    const call = (out[1].content as readonly { result?: string }[])[0];
    expect(JSON.parse(call.result!)).toEqual({
      content: [
        { type: "text", text: "Preview rendered: 1 page(s)." },
        { type: "text", text: IMAGE_NOT_SHOWN_TEXT },
      ],
      isError: false,
    });
  });

  it("keeps messages without images as the same objects", () => {
    const messages: ThreadMessageLike[] = [
      { role: "user", content: "hi" },
      { role: "assistant", content: [{ type: "text", text: "hello" }] },
    ];
    const out = withoutImages(messages);
    expect(out[0]).toBe(messages[0]);
    expect(out[1]).toBe(messages[1]);
  });
});

const errorEnd = (
  message: string
): { isEnd: true; responseMessage: ThreadMessageLike } => ({
  isEnd: true,
  responseMessage: {
    role: "assistant",
    content: "",
    status: {
      type: "incomplete",
      reason: "error",
      error: { code: "not_found", message },
    },
  } as ThreadMessageLike,
});

const okEnd: SendMessageResult = {
  isEnd: true,
  responseMessage: { role: "assistant", content: "done" },
};

const withPreview: ThreadMessageLike[] = [
  { role: "user", content: "make the same form" },
  {
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId: "c1",
        toolName: "preview",
        args: {},
        argsText: "{}",
        result: preview,
      },
    ],
  },
];

const route = {
  providerType: "openrouter" as const,
  baseUrl: "https://openrouter.ai/api/v1",
  modelId: "z-ai/glm-5.3",
};

const collect = async (gen: AsyncGenerator<SendMessageResult>) => {
  const out: SendMessageResult[] = [];
  for await (const r of gen) out.push(r);
  return out;
};

describe("isImageInputRefusal", () => {
  it("recognises the routes' refusals of image input", () => {
    for (const message of [
      "404 No endpoints found that support image input",
      "Invalid content type. image_url is only supported by certain models.",
      "This model does not support image input",
      "This model doesn't support images.",
      "model does not support vision",
      'Error: {"error":"model does not support images"}',
      "The model does not support image input for this model.",
      "This model does not support images\nSee the model card.",
      "image input is not supported - hint: if this is unexpected, you may need to provide the mmproj",
      "Image input not supported for this model",
      "glm-5 is not a multimodal model",
    ]) {
      expect(isImageInputRefusal(errorEnd(message).responseMessage)).toBe(true);
    }
  });

  it("ignores other errors and finished answers", () => {
    expect(
      isImageInputRefusal(errorEnd("429 Rate limit exceeded").responseMessage)
    ).toBe(false);
    // Errors about one image's size, count or format: the model does take
    // images, so its later rounds must keep them.
    for (const message of [
      "Image exceeds 20 MB",
      "Model X supports image input of at most 20MB",
      "This model supports image input up to 5 images per request",
      "This model supports image input only as base64",
      "The model does not support image/webp",
      "This model does not support images larger than 20MB",
      "This model does not support image input with more than 5 images",
      "The model does not support images over 5 MB.",
      "image input not supported for files larger than 20 MB",
      "Image input is not supported in PNG format with transparency",
    ]) {
      expect(isImageInputRefusal(errorEnd(message).responseMessage)).toBe(
        false
      );
    }
    expect(isImageInputRefusal({ role: "assistant", content: "ok" })).toBe(
      false
    );
  });
});

describe("withImageInputFallback", () => {
  it("sends the round again without images when the route refuses them", async () => {
    const sent: ThreadMessageLike[][] = [];
    const out = await collect(
      withImageInputFallback(route, withPreview, async function* (round) {
        sent.push(round);
        yield sent.length === 1
          ? errorEnd("404 No endpoints found that support image input")
          : okEnd;
      })
    );

    expect(out).toEqual([okEnd]);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(withoutImages(withPreview));
    // later rounds on the route skip the refused request
    expect(
      takesImages({
        ...route,
        capabilities: CapabilitiesUI.Chat | CapabilitiesUI.Vision,
      })
    ).toBe(false);
  });

  it("offers the route images again once its refusal is old", async () => {
    // OpenRouter refuses this way as well while the vision endpoints are
    // down or filtered out by the account's settings, which can change.
    vi.useFakeTimers();
    try {
      await collect(
        withImageInputFallback(route, withPreview, async function* () {
          yield errorEnd("404 No endpoints found that support image input");
        })
      );
      const profile = {
        ...route,
        capabilities: CapabilitiesUI.Chat | CapabilitiesUI.Vision,
      };

      vi.advanceTimersByTime(IMAGE_REFUSAL_TTL_MS - 1);
      expect(takesImages(profile)).toBe(false);
      vi.advanceTimersByTime(1);
      expect(takesImages(profile)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes other errors through without retrying", async () => {
    let calls = 0;
    const failure = errorEnd("500 Internal Server Error");
    const out = await collect(
      withImageInputFallback(route, withPreview, async function* () {
        calls++;
        yield failure;
      })
    );
    expect(out).toEqual([failure]);
    expect(calls).toBe(1);
  });

  it("does not retry a round that carries no images", async () => {
    let calls = 0;
    const refusal = errorEnd("404 No endpoints found that support image input");
    const out = await collect(
      withImageInputFallback(
        route,
        [{ role: "user", content: "hi" }],
        async function* () {
          calls++;
          yield refusal;
        }
      )
    );
    expect(out).toEqual([refusal]);
    expect(calls).toBe(1);
  });

  it("does not retry once the answer has started streaming", async () => {
    let calls = 0;
    const delta: SendMessageResult = { role: "assistant", content: "par" };
    const refusal = errorEnd("404 No endpoints found that support image input");
    const out = await collect(
      withImageInputFallback(route, withPreview, async function* () {
        calls++;
        yield delta;
        yield refusal;
      })
    );
    expect(out).toEqual([delta, refusal]);
    expect(calls).toBe(1);
  });
});
