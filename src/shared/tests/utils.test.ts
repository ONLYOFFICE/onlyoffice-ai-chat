import type { ThreadMessageLike } from "@assistant-ui/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  convertMessagesToMd,
  getMessageText,
  getMessageTitleFromMd,
  getVerboseExport,
  removeSpecialCharacter,
  setVerboseExport,
} from "../../utils";
import { buildCompactionMessage } from "../../core/actions/compaction/history";
import { setUsageDebug } from "../../core/providers/usage";
import {
  cn,
  isDjVu,
  isDocument,
  isPdf,
  isPdfForm,
  isPresentation,
  isSpreadsheet,
  isVisio,
  isXps,
  sanitizeProviderName,
} from "../utils";

describe("convertMessagesToMd", () => {
  it("returns empty string for empty array", () => {
    expect(convertMessagesToMd([])).toBe("");
  });

  it("wraps user text content in ## heading", () => {
    const messages: ThreadMessageLike[] = [
      { role: "user", content: [{ type: "text", text: "Hello" }] },
    ];
    expect(convertMessagesToMd(messages)).toBe("## Hello\n\n");
  });

  it("outputs assistant text content as plain text", () => {
    const messages: ThreadMessageLike[] = [
      { role: "assistant", content: [{ type: "text", text: "Hi there" }] },
    ];
    expect(convertMessagesToMd(messages)).toBe("Hi there\n\n");
  });

  it("handles string content in array", () => {
    const messages: ThreadMessageLike[] = [
      { role: "user", content: "plain string" },
    ];
    expect(convertMessagesToMd(messages)).toBe("## plain string\n\n");
  });

  it("leaves a compaction summary out, as the user never said it", () => {
    const messages: ThreadMessageLike[] = [
      { role: "user", content: [{ type: "text", text: "Hello" }] },
      { role: "assistant", content: [{ type: "text", text: "Hi there" }] },
      buildCompactionMessage("the recap", {
        coversUntil: "m-2",
        coveredCount: 2,
        estimatedTokens: 10,
        contextWindow: 100,
      }),
      { role: "user", content: [{ type: "text", text: "Next" }] },
    ];
    expect(convertMessagesToMd(messages, { verbose: false })).toBe(
      "## Hello\n\nHi there\n\n## Next\n\n"
    );
  });

  it("writes a compaction summary as plain text in the debug export", () => {
    const summary = buildCompactionMessage("the recap", {
      coversUntil: "m-2",
      coveredCount: 2,
      estimatedTokens: 10,
      contextWindow: 100,
    });
    const md = convertMessagesToMd([summary], { verbose: true });
    expect(md).toContain("the recap");
    expect(md).not.toContain("## ");
  });

  it("skips tool-call content parts", () => {
    const messages: ThreadMessageLike[] = [
      {
        role: "assistant",
        content: [
          { type: "text", text: "Before tool" },
          {
            type: "tool-call",
            toolCallId: "1",
            toolName: "test",
            args: {},
          },
          { type: "text", text: "After tool" },
        ],
      },
    ];
    expect(convertMessagesToMd(messages)).toBe("Before tool\n\nAfter tool\n\n");
  });

  it("handles multiple messages with mixed roles", () => {
    const messages: ThreadMessageLike[] = [
      { role: "user", content: [{ type: "text", text: "Question" }] },
      { role: "assistant", content: [{ type: "text", text: "Answer" }] },
      { role: "user", content: [{ type: "text", text: "Follow up" }] },
    ];
    expect(convertMessagesToMd(messages)).toBe(
      "## Question\n\nAnswer\n\n## Follow up\n\n"
    );
  });

  it("handles string content parts in array for assistant", () => {
    const messages: ThreadMessageLike[] = [
      // @ts-expect-error — testing runtime behavior with string parts in array
      { role: "assistant", content: ["raw string part"] },
    ];
    expect(convertMessagesToMd(messages)).toBe("raw string part\n\n");
  });

  it("handles string content parts in array for user", () => {
    const messages: ThreadMessageLike[] = [
      // @ts-expect-error — testing runtime behavior with string parts in array
      { role: "user", content: ["user string"] },
    ];
    expect(convertMessagesToMd(messages)).toBe("## user string\n\n");
  });

  it("skips null/undefined/non-object parts", () => {
    const messages: ThreadMessageLike[] = [
      // @ts-expect-error — testing runtime safety
      { role: "assistant", content: [null, undefined, 42] },
    ];
    expect(convertMessagesToMd(messages)).toBe("");
  });

  it("skips unknown content part types", () => {
    const messages: ThreadMessageLike[] = [
      {
        role: "assistant",
        // @ts-expect-error — testing runtime behavior with unknown type
        content: [{ type: "image", url: "http://example.com" }],
      },
    ];
    expect(convertMessagesToMd(messages)).toBe("");
  });

  it("handles assistant string content (not array)", () => {
    const messages: ThreadMessageLike[] = [
      { role: "assistant", content: "assistant string" },
    ];
    expect(convertMessagesToMd(messages)).toBe("assistant string\n\n");
  });
});

describe("getMessageText", () => {
  it("returns the string content as-is", () => {
    const message: ThreadMessageLike = {
      role: "assistant",
      content: "plain string body",
    };
    expect(getMessageText(message)).toBe("plain string body");
  });

  it("returns empty string for non-string non-array content", () => {
    // @ts-expect-error — testing runtime safety
    expect(getMessageText({ role: "assistant", content: undefined })).toBe("");
    // @ts-expect-error — testing runtime safety
    expect(getMessageText({ role: "assistant", content: null })).toBe("");
    // @ts-expect-error — testing runtime safety
    expect(getMessageText({ role: "assistant", content: 42 })).toBe("");
  });

  it("joins multiple text parts with double newline", () => {
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        { type: "text", text: "alpha" },
        { type: "text", text: "beta" },
      ],
    };
    expect(getMessageText(message)).toBe("alpha\n\nbeta");
  });

  it("does not prefix user messages with `## ` (no role decoration)", () => {
    const message: ThreadMessageLike = {
      role: "user",
      content: [{ type: "text", text: "hi" }],
    };
    expect(getMessageText(message)).toBe("hi");
  });

  it("includes bare-string parts in array content", () => {
    const message = {
      role: "assistant",
      content: ["raw chunk", { type: "text", text: "structured" }],
    } as unknown as ThreadMessageLike;
    expect(getMessageText(message)).toBe("raw chunk\n\nstructured");
  });

  it("skips tool-call parts", () => {
    const message = {
      role: "assistant",
      content: [
        { type: "text", text: "before" },
        { type: "tool-call", toolName: "search", args: {} },
        { type: "text", text: "after" },
      ],
    } as unknown as ThreadMessageLike;
    expect(getMessageText(message)).toBe("before\n\nafter");
  });

  it("skips null/undefined/non-object parts in array", () => {
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        // @ts-expect-error — testing runtime safety
        null,
        // @ts-expect-error — testing runtime safety
        undefined,
        // @ts-expect-error — testing runtime safety
        42,
        { type: "text", text: "kept" },
      ],
    };
    expect(getMessageText(message)).toBe("kept");
  });

  it("skips text parts with non-string text field", () => {
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        // @ts-expect-error — testing runtime safety
        { type: "text", text: 123 },
        { type: "text", text: "ok" },
      ],
    };
    expect(getMessageText(message)).toBe("ok");
  });

  it("returns empty string when array has no text parts", () => {
    const message: ThreadMessageLike = {
      role: "assistant",
      content: [
        // @ts-expect-error — testing runtime behavior with unknown type
        { type: "image", url: "http://example.com" },
      ],
    };
    expect(getMessageText(message)).toBe("");
  });

  it("returns empty string for empty array", () => {
    const message: ThreadMessageLike = { role: "assistant", content: [] };
    expect(getMessageText(message)).toBe("");
  });
});

describe("verbose (debug) export", () => {
  afterEach(() => {
    setVerboseExport(false);
  });

  const toolMessage = {
    role: "assistant",
    content: [
      { type: "reasoning", text: "thinking about it" },
      { type: "text", text: "Before tool" },
      {
        type: "tool-call",
        toolCallId: "1",
        toolName: "web_search",
        args: { query: "weather", aiChatIntent: "Searching the web…" },
        result: { data: [{ id: "a" }] },
      },
      { type: "text", text: "After tool" },
    ],
  } as unknown as ThreadMessageLike;

  it("is off by default", () => {
    expect(getVerboseExport()).toBe(false);
    expect(convertMessagesToMd([toolMessage])).toBe(
      "Before tool\n\nAfter tool\n\n"
    );
  });

  it("writes tool calls, arguments, results and reasoning when enabled", () => {
    setVerboseExport(true);
    const md = convertMessagesToMd([toolMessage]);

    expect(md).toContain("**Reasoning:**");
    expect(md).toContain("thinking about it");
    expect(md).toContain("**Tool call:** `web_search`");
    expect(md).toContain("Searching the web…");
    expect(md).toContain('"query": "weather"');
    expect(md).toContain('"id": "a"');
    expect(md).toContain("Before tool");
    expect(md).toContain("After tool");
  });

  it("strips the synthetic aiChatIntent field from the argument dump", () => {
    setVerboseExport(true);
    expect(convertMessagesToMd([toolMessage])).not.toContain("aiChatIntent");
  });

  it("marks a tool call that has no result yet", () => {
    setVerboseExport(true);
    const pending = {
      role: "assistant",
      content: [{ type: "tool-call", toolName: "t", args: {} }],
    } as unknown as ThreadMessageLike;
    expect(convertMessagesToMd([pending])).toContain("Result: _(none)_");
  });

  it("includes attachment parts", () => {
    setVerboseExport(true);
    const withImage = {
      role: "user",
      content: [{ type: "image", image: "data:image/png;base64,AAA" }],
    } as unknown as ThreadMessageLike;
    expect(convertMessagesToMd([withImage])).toContain("**Attachment (image)");
  });

  it("re-indents a stringified JSON tool result", () => {
    setVerboseExport(true);
    const stringResult = {
      role: "assistant",
      content: [
        { type: "tool-call", toolName: "t", args: {}, result: '{"ok":true}' },
      ],
    } as unknown as ThreadMessageLike;
    expect(convertMessagesToMd([stringResult])).toContain('"ok": true');
  });

  it("keeps a non-JSON string tool result verbatim", () => {
    setVerboseExport(true);
    const textResult = {
      role: "assistant",
      content: [
        { type: "tool-call", toolName: "t", args: {}, result: "plain output" },
      ],
    } as unknown as ThreadMessageLike;
    expect(convertMessagesToMd([textResult])).toContain("plain output");
  });

  it("is honoured by getMessageText too", () => {
    setVerboseExport(true);
    const text = getMessageText(toolMessage);
    expect(text).toContain("**Tool call:** `web_search`");
    expect(text).toContain("**Reasoning:**");
  });

  it("can be overridden per call in both directions", () => {
    setVerboseExport(true);
    expect(convertMessagesToMd([toolMessage], { verbose: false })).toBe(
      "Before tool\n\nAfter tool\n\n"
    );

    setVerboseExport(false);
    expect(convertMessagesToMd([toolMessage], { verbose: true })).toContain(
      "**Tool call:**"
    );
    expect(getMessageText(toolMessage, { verbose: true })).toContain(
      "**Tool call:**"
    );
  });

  describe("desktop editor debug mode (User-Agent)", () => {
    /** Swap in a User-Agent for one assertion. */
    const withUserAgent = (ua: string | undefined, assert: () => void) => {
      const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
      Object.defineProperty(globalThis, "navigator", {
        value: ua === undefined ? undefined : { userAgent: ua },
        configurable: true,
        writable: true,
      });
      try {
        assert();
      } finally {
        if (original) Object.defineProperty(globalThis, "navigator", original);
        else
          delete (globalThis as unknown as Record<string, unknown>).navigator;
      }
    };

    /** The real desktop editor User-Agent, debug build. */
    const DEBUG_UA =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
      "(KHTML, like Gecko) Chrome/109.0.0.0 AscDesktopEditor/2.5.565.0 " +
      "DebugMode Safari/537.36";

    /** The same editor without the debug token. */
    const RELEASE_UA = DEBUG_UA.replace(" DebugMode", "");

    it("turns verbose export on for a DebugMode User-Agent", () => {
      withUserAgent(DEBUG_UA, () => {
        expect(getVerboseExport()).toBe(true);
        expect(convertMessagesToMd([toolMessage])).toContain("**Tool call:**");
      });
    });

    it("stays off for the release desktop editor", () => {
      withUserAgent(RELEASE_UA, () => {
        expect(getVerboseExport()).toBe(false);
        expect(convertMessagesToMd([toolMessage])).toBe(
          "Before tool\n\nAfter tool\n\n"
        );
      });
    });

    it("stays off for an ordinary browser", () => {
      withUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
          "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        () => {
          expect(getVerboseExport()).toBe(false);
        }
      );
    });

    it("matches DebugMode as a whole token only", () => {
      withUserAgent(
        RELEASE_UA.replace("AscDesktopEditor", "DebugModeless"),
        () => {
          expect(getVerboseExport()).toBe(false);
        }
      );
    });

    it("matches the token at the very end of the User-Agent", () => {
      withUserAgent(`${RELEASE_UA} DebugMode`, () => {
        expect(getVerboseExport()).toBe(true);
      });
    });

    it("does not throw when navigator is absent (SSR / Node)", () => {
      withUserAgent(undefined, () => {
        expect(getVerboseExport()).toBe(false);
      });
    });

    it("still honours an explicit setVerboseExport(true) without the token", () => {
      withUserAgent(RELEASE_UA, () => {
        setVerboseExport(true);
        expect(getVerboseExport()).toBe(true);
      });
    });
  });
});

describe("removeSpecialCharacter", () => {
  it("removes backslash, slash, colon, asterisk, quotes, angle brackets, pipe, question mark", () => {
    expect(removeSpecialCharacter('a\\b/c:d*e"f<g>h|i?j')).toBe("abcdefghij");
  });

  it("returns same string if no special chars", () => {
    expect(removeSpecialCharacter("hello world")).toBe("hello world");
  });

  it("handles empty string", () => {
    expect(removeSpecialCharacter("")).toBe("");
  });
});

describe("getMessageTitleFromMd", () => {
  it("extracts title from first line removing ## prefix", () => {
    expect(getMessageTitleFromMd("## Hello World\n\nBody")).toBe("Hello World");
  });

  it("truncates to 30 characters", () => {
    const long = `## ${"a".repeat(50)}\n\nBody`;
    expect(getMessageTitleFromMd(long)).toHaveLength(30);
  });

  it("removes special characters from title", () => {
    expect(getMessageTitleFromMd('## Hello "World"')).toBe("Hello World");
  });
});

describe("sanitizeProviderName", () => {
  it("delegates to removeSpecialCharacter", () => {
    expect(sanitizeProviderName('My Provider: "test"')).toBe(
      "My Provider test"
    );
  });
});

describe("cn", () => {
  it("merges tailwind classes", () => {
    expect(cn("px-2", "py-1")).toBe("px-2 py-1");
  });
});

// File type detection utilities — host-specific but pure functions
describe("file type detection", () => {
  it("isDocument detects document type via bitmask 0x40", () => {
    expect(isDocument(0x40)).toBe(true);
    expect(isDocument(0x41)).toBe(true);
    expect(isDocument(0x00)).toBe(false);
  });

  it("isPresentation detects presentation type via bitmask 0x80", () => {
    expect(isPresentation(0x80)).toBe(true);
    expect(isPresentation(0x00)).toBe(false);
  });

  it("isSpreadsheet detects spreadsheet type via bitmask 0x0100", () => {
    expect(isSpreadsheet(0x0100)).toBe(true);
    expect(isSpreadsheet(0x00)).toBe(false);
  });

  it("isPdf detects PDF types 0x0201 and 0x0209", () => {
    expect(isPdf(0x0201)).toBe(true);
    expect(isPdf(0x0209)).toBe(true);
    expect(isPdf(0x0200)).toBe(false);
  });

  it("isDjVu detects type 0x0203", () => {
    expect(isDjVu(0x0203)).toBe(true);
    expect(isDjVu(0x00)).toBe(false);
  });

  it("isXps detects type 0x0204", () => {
    expect(isXps(0x0204)).toBe(true);
    expect(isXps(0x00)).toBe(false);
  });

  it("isPdfForm detects type 0x0057", () => {
    expect(isPdfForm(0x0057)).toBe(true);
    expect(isPdfForm(0x00)).toBe(false);
  });

  it("isVisio detects visio type via bitmask 0x4000", () => {
    expect(isVisio(0x4000)).toBe(true);
    expect(isVisio(0x00)).toBe(false);
  });
});

describe("usage block in the export", () => {
  afterEach(() => {
    setVerboseExport(false);
    setUsageDebug(false);
  });

  const user = {
    role: "user",
    content: [{ type: "text", text: "Question" }],
  } as ThreadMessageLike;
  const reply = {
    role: "assistant",
    content: [{ type: "text", text: "Answer" }],
    metadata: {
      steps: [
        { usage: { inputTokens: 100, outputTokens: 10 } },
        {
          usage: { inputTokens: 200, outputTokens: 20 },
          stats: { cacheReadTokens: 150, cost: 0.5, costUnit: "credits" },
        },
      ],
    },
  } as unknown as ThreadMessageLike;

  it("is left out by default", () => {
    expect(convertMessagesToMd([user, reply])).toBe(
      "## Question\n\nAnswer\n\n"
    );
    expect(getMessageText(reply)).toBe("Answer");
  });

  it("follows the reply while the usage debug mode is on", () => {
    setUsageDebug(true);
    expect(convertMessagesToMd([user, reply])).toBe(
      "## Question\n\nAnswer\n\n" +
        "**Usage:** in 200 (cache read 150) · out 30 · 0.500000 credits\n\n" +
        "- Round 1: in 100 · out 10\n" +
        "- Round 2: in 200 (cache read 150) · out 20 · 0.500000 credits\n\n"
    );
    expect(getMessageText(reply)).toBe(
      "Answer\n\n" +
        "**Usage:** in 200 (cache read 150) · out 30 · 0.500000 credits\n\n" +
        "- Round 1: in 100 · out 10\n" +
        "- Round 2: in 200 (cache read 150) · out 20 · 0.500000 credits"
    );
  });

  it("is written by a verbose export too", () => {
    expect(convertMessagesToMd([reply], { verbose: true })).toContain(
      "**Usage:** in 200"
    );
  });

  it("stays out of the prose-only rendering a file title is derived from", () => {
    setUsageDebug(true);
    expect(convertMessagesToMd([reply], { verbose: false })).toBe("Answer\n\n");
    expect(getMessageText(reply, { verbose: false })).toBe("Answer");
  });

  it("can be asked for, or refused, per call", () => {
    expect(convertMessagesToMd([reply], { usage: true })).toContain(
      "**Usage:**"
    );
    setUsageDebug(true);
    expect(convertMessagesToMd([reply], { usage: false })).toBe("Answer\n\n");
  });

  it("writes a single round without the per-round list", () => {
    const single = {
      role: "assistant",
      content: [{ type: "text", text: "Answer" }],
      metadata: { steps: [{ usage: { inputTokens: 1, outputTokens: 2 } }] },
    } as unknown as ThreadMessageLike;
    expect(convertMessagesToMd([single], { usage: true })).toBe(
      "Answer\n\n**Usage:** in 1 · out 2\n\n"
    );
  });

  it("writes nothing for a reply without usage, and never for a user turn", () => {
    const bare = {
      role: "assistant",
      content: [{ type: "text", text: "Answer" }],
    } as ThreadMessageLike;
    expect(convertMessagesToMd([user, bare], { usage: true })).toBe(
      "## Question\n\nAnswer\n\n"
    );
  });
});
