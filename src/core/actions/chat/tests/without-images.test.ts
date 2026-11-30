import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import { CapabilitiesUI } from "../../../../shared/capabilities-ui";
import {
  IMAGE_NOT_SHOWN_TEXT,
  takesImages,
  withoutImages,
} from "../without-images";

const preview = JSON.stringify({
  content: [
    { type: "text", text: "Preview rendered: 1 page(s)." },
    { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" },
  ],
  isError: false,
});

describe("takesImages", () => {
  it("follows the Vision bit; a profile without capabilities takes images", () => {
    expect(takesImages(CapabilitiesUI.Chat | CapabilitiesUI.Tools)).toBe(false);
    expect(
      takesImages(
        CapabilitiesUI.Chat | CapabilitiesUI.Vision | CapabilitiesUI.Tools
      )
    ).toBe(true);
    expect(takesImages(undefined)).toBe(true);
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
