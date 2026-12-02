import type { ThreadMessageLike } from "@assistant-ui/react";
import { describe, expect, it, vi } from "vitest";
import {
  buildFileRefBlock,
  buildImageRefBlock,
  collectRefIds,
  resolveAttachmentRefs,
  toTitleMessage,
} from "../attachment-resolution";
import type { AttachmentsStorage } from "../../storage";

const toolCall = (result: unknown) => ({
  type: "tool-call" as const,
  toolCallId: "c1",
  toolName: "screenshot",
  args: {},
  result,
});

const assistant = (parts: unknown[]): ThreadMessageLike =>
  ({ role: "assistant", content: parts }) as ThreadMessageLike;

const storageWith = (records: unknown[]) =>
  ({
    readManyByIds: vi.fn().mockResolvedValue(records),
  }) as unknown as AttachmentsStorage;

describe("attachment-resolution — image attached by path", () => {
  const user = (parts: unknown[]): ThreadMessageLike =>
    ({ role: "user", content: parts }) as ThreadMessageLike;

  // Bug 84454: a JPG uploaded in DocSpace comes back with both a path and
  // the inlined bytes; the model must receive the picture, not a path block
  // that sends it to a text tool.
  it("sends the image bytes for an image record with a path and a data URL", async () => {
    const storage = storageWith([
      {
        id: "img-1",
        kind: "image",
        title: "shot.jpg",
        base64: "data:image/jpeg;base64,/9j/BYTES",
        path: "12345/shot.jpg",
      },
    ]);
    const [msg] = await resolveAttachmentRefs(
      [user([buildImageRefBlock({ id: "img-1", title: "shot.jpg" })])],
      storage
    );
    expect(msg.content).toEqual([
      {
        type: "image",
        image: "data:image/jpeg;base64,/9j/BYTES",
        name: "shot.jpg",
      },
    ]);
  });

  it("sends a desktop host's preview data URL as the image, not the path", async () => {
    const storage = storageWith([
      {
        id: "img-1",
        kind: "image",
        title: "shot.png",
        base64: "data:image/png;base64,PREVIEW",
        path: "C:\\pics\\shot.png",
      },
    ]);
    const [msg] = await resolveAttachmentRefs(
      [user([buildImageRefBlock({ id: "img-1", title: "shot.png" })])],
      storage
    );
    expect(msg.content).toEqual([
      {
        type: "image",
        image: "data:image/png;base64,PREVIEW",
        name: "shot.png",
      },
    ]);
  });

  it.each([
    ["no base64", undefined],
    ["an empty base64", ""],
    [
      "a presigned URL that was not inlined",
      "https://portal/presigned/shot.png",
    ],
    ["a non-image data URL", "data:application/octet-stream;base64,AAAA"],
  ])(
    "sends the path for an image record with a path and %s",
    async (_, base64) => {
      const storage = storageWith([
        {
          id: "img-1",
          kind: "image",
          title: "shot.png",
          ...(base64 === undefined ? {} : { base64 }),
          path: "C:\\pics\\shot.png",
        },
      ]);
      const [msg] = await resolveAttachmentRefs(
        [user([buildImageRefBlock({ id: "img-1", title: "shot.png" })])],
        storage
      );
      const [block] = msg.content as unknown as {
        type: string;
        text: string;
      }[];
      expect(block.type).toBe("text");
      expect(block.text).toContain("[attached image: shot.png]");
      expect(block.text).toContain("Path: C:\\pics\\shot.png");
      expect(block.text).not.toContain("AAAA");
    }
  );

  it("keeps an image without a path inline", async () => {
    const [msg] = await resolveAttachmentRefs(
      [user([buildImageRefBlock({ id: "img-1", title: "shot.png" })])],
      storageWith([
        { id: "img-1", kind: "image", title: "shot.png", base64: "data:x" },
      ])
    );
    expect(msg.content).toEqual([
      { type: "image", image: "data:x", name: "shot.png" },
    ]);
  });
});

describe("attachment-resolution — tool-result image refs", () => {
  const persisted = JSON.stringify({
    content: [
      { type: "text", text: "Captured" },
      { type: "image", ref: "att-1", mimeType: "image/jpeg" },
      { type: "image", ref: "att-2" },
    ],
    isError: false,
  });

  it("collects refs from MCP image blocks alongside message-part refs", () => {
    const ids = collectRefIds([
      {
        role: "user",
        content: [buildImageRefBlock({ id: "u-1", title: "photo.png" })],
      } as ThreadMessageLike,
      assistant([toolCall(persisted)]),
    ]);
    expect(ids).toEqual(["u-1", "att-1", "att-2"]);
  });

  it("ignores tool results without a ref and non-envelope results", () => {
    expect(
      collectRefIds([
        assistant([
          toolCall(JSON.stringify({ content: [{ type: "text", text: "x" }] })),
          toolCall(JSON.stringify({ data: { ref: "legacy" } })),
          toolCall("plain"),
          toolCall(undefined),
        ]),
      ])
    ).toEqual([]);
  });

  it("hydrates refs back to inline MCP image blocks for the provider", async () => {
    const storage = storageWith([
      { id: "att-1", kind: "image", base64: "data:image/jpeg;base64,AAAA" },
      // Raw base64 (no data: prefix) is accepted too.
      { id: "att-2", kind: "image", base64: "BBBB" },
    ]);
    const [msg] = await resolveAttachmentRefs(
      [assistant([toolCall(persisted)])],
      storage
    );
    const part = (msg.content as unknown as Array<{ result: string }>)[0];
    expect(JSON.parse(part.result)).toEqual({
      content: [
        { type: "text", text: "Captured" },
        { type: "image", data: "AAAA", mimeType: "image/jpeg" },
        { type: "image", data: "BBBB", mimeType: "image/png" },
      ],
      isError: false,
    });
    expect(storage.readManyByIds).toHaveBeenCalledWith(["att-1", "att-2"]);
  });

  it("collapses a missing attachment to an unavailable notice", async () => {
    const [msg] = await resolveAttachmentRefs(
      [assistant([toolCall(persisted)])],
      storageWith([
        { id: "att-1", kind: "image", base64: "data:image/jpeg;base64,A" },
      ])
    );
    const part = (msg.content as unknown as Array<{ result: string }>)[0];
    expect(JSON.parse(part.result).content[2]).toEqual({
      type: "text",
      text: "[image unavailable]",
    });
  });

  it("hydrates images of the current turn only, earlier ones become text", async () => {
    const userMsg = { role: "user", content: "next" } as ThreadMessageLike;
    const storage = storageWith([
      { id: "att-1", kind: "image", base64: "data:image/jpeg;base64,AAAA" },
      { id: "att-2", kind: "image", base64: "BBBB" },
    ]);
    // Every persisted tool image gets its own attachment id.
    const earlierResult = persisted
      .replace("att-1", "old-1")
      .replace("att-2", "old-2");
    const [earlier, , current] = await resolveAttachmentRefs(
      [
        assistant([toolCall(earlierResult)]),
        userMsg,
        assistant([toolCall(persisted)]),
      ],
      storage
    );
    const resultOf = (msg: ThreadMessageLike) =>
      JSON.parse(
        (msg.content as unknown as Array<{ result: string }>)[0].result
      ) as { content: unknown[] };

    expect(resultOf(earlier).content).toEqual([
      { type: "text", text: "Captured" },
      { type: "text", text: "[image from an earlier tool result, not resent]" },
      { type: "text", text: "[image from an earlier tool result, not resent]" },
    ]);
    expect(resultOf(current).content[1]).toEqual({
      type: "image",
      data: "AAAA",
      mimeType: "image/jpeg",
    });
  });

  it("does not read earlier-turn images from storage", async () => {
    const storage = storageWith([]);
    await resolveAttachmentRefs(
      [
        assistant([toolCall(persisted)]),
        { role: "user", content: "next" } as ThreadMessageLike,
      ],
      storage
    );
    expect(storage.readManyByIds).not.toHaveBeenCalled();
  });

  it("leaves a tool-call without image refs untouched", async () => {
    const plain = toolCall(
      JSON.stringify({ content: [{ type: "text", text: "no image" }] })
    );
    const storage = storageWith([]);
    const [msg] = await resolveAttachmentRefs([assistant([plain])], storage);
    expect((msg.content as unknown[])[0]).toBe(plain);
    expect(storage.readManyByIds).not.toHaveBeenCalled();
  });
});

describe("attachment-resolution — file refs", () => {
  const user = (parts: unknown[]): ThreadMessageLike =>
    ({ role: "user", content: parts }) as ThreadMessageLike;
  const ref = buildFileRefBlock({
    id: "f-1",
    title: "report.docx",
    path: "/docs/report.docx",
    type: 7,
  });

  it("inlines the stored content when there is one", async () => {
    const [msg] = await resolveAttachmentRefs(
      [user([ref])],
      storageWith([
        {
          id: "f-1",
          kind: "file",
          title: "report.docx",
          path: "/docs/report.docx",
          type: 7,
          content: "hello",
        },
      ])
    );
    expect((msg.content as unknown[])[0]).toEqual({
      type: "file",
      mimeType: JSON.stringify({ path: "/docs/report.docx", type: 7 }),
      data: "hello",
    });
  });

  it("hands the model the path when the file was attached without content", async () => {
    const [msg] = await resolveAttachmentRefs(
      [user([ref])],
      storageWith([
        {
          id: "f-1",
          kind: "file",
          title: "report.docx",
          path: "/docs/report.docx",
          type: 7,
        },
      ])
    );
    const part = (
      msg.content as unknown as { type: string; text: string }[]
    )[0];
    expect(part.type).toBe("text");
    expect(part.text).toContain("[attached file: report.docx]");
    expect(part.text).toContain("Path: /docs/report.docx");
  });
});

describe("toTitleMessage", () => {
  const user = (parts: unknown[]): ThreadMessageLike =>
    ({ role: "user", content: parts }) as ThreadMessageLike;

  it("names a message led by a file instead of carrying its content", () => {
    const msg = user([
      buildFileRefBlock({
        id: "f1",
        title: "Report.pdf",
        path: "/My/Report.pdf",
      }),
    ]);
    expect(toTitleMessage(msg).content).toEqual([
      { type: "text", text: "[attached file: Report.pdf]" },
    ]);
  });

  it("names legacy inline blocks by the image name and the file's path", () => {
    const msg = user([
      { type: "text", text: "  " },
      { type: "image", image: "data:image/png;base64,AAAA", name: "chart.png" },
      {
        type: "file",
        mimeType: JSON.stringify({ path: "/Docs/Plan.docx", type: 7 }),
        data: "a very long document",
      },
      { type: "file", mimeType: "text/plain", data: "x" },
      { type: "tool-call", toolCallId: "c", toolName: "t", args: {} },
    ]);
    expect(toTitleMessage(msg).content).toEqual([
      {
        type: "text",
        text:
          "[attached image: chart.png]\n" +
          "[attached file: Plan.docx]\n" +
          "[attached file: file]",
      },
    ]);
  });

  it("keeps the message's role and metadata", () => {
    const msg = {
      ...user([buildImageRefBlock({ id: "i1", title: "shot.jpg" })]),
      metadata: { custom: { contextEntityId: "42" } },
    } as ThreadMessageLike;
    const out = toTitleMessage(msg);
    expect(out.role).toBe("user");
    expect(out.metadata).toEqual({ custom: { contextEntityId: "42" } });
  });
});
