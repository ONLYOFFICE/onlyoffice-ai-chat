import { describe, expect, it } from "vitest";
import type { ThreadMessageLike } from "@assistant-ui/react";
import type { TMCPItem } from "../../../../shared/mcp-item";
import {
  BASE_TOOLS_KEY,
  pinBaseTools,
  readBaseTools,
  withBaseTools,
} from "../base-tools";

const tool = (name: string, serverType = "ONLYOFFICE"): TMCPItem => ({
  name,
  description: name,
  serverType,
  inputSchema: { type: "object", properties: {} },
});

const user = (custom?: Record<string, unknown>): ThreadMessageLike =>
  ({
    role: "user",
    content: [{ type: "text", text: "hi" }],
    ...(custom ? { metadata: { custom } } : {}),
  }) as ThreadMessageLike;

describe("services/ai/base-tools/pinBaseTools", () => {
  it("changes nothing when no server is named", () => {
    const tools = [tool("open_document")];
    expect(pinBaseTools(tools, [], {})).toEqual({ tools });
  });

  it("keeps every tool of a server seen for the first time and reports them", () => {
    const tools = [
      tool("create_document"),
      tool("open_document"),
      tool("x", "github"),
    ];
    const out = pinBaseTools(tools, ["ONLYOFFICE"], {});
    expect(out.tools.map((t) => t.deferLoading)).toEqual([
      false,
      false,
      undefined,
    ]);
    expect(out.added).toEqual({
      ONLYOFFICE: ["create_document", "open_document"],
    });
  });

  it("keeps only the stored tools and leaves the later ones to the round", () => {
    const tools = [tool("add_chart"), tool("open_document")];
    const out = pinBaseTools(tools, ["ONLYOFFICE"], {
      ONLYOFFICE: ["open_document", "gone_tool"],
    });
    expect(out.tools[0]).toEqual(tool("add_chart"));
    expect(out.tools[1].deferLoading).toBe(false);
    expect(out.added).toBeUndefined();
  });

  it("leaves a source's own mark alone", () => {
    const marked = { ...tool("open_document"), deferLoading: true };
    const out = pinBaseTools([marked], ["ONLYOFFICE"], {});
    expect(out.tools[0].deferLoading).toBe(true);
  });
});

describe("services/ai/base-tools/stored sets", () => {
  it("reads the earliest set of each server", () => {
    const messages = [
      user({ [BASE_TOOLS_KEY]: { ONLYOFFICE: ["a"] } }),
      user(),
      user({ [BASE_TOOLS_KEY]: { ONLYOFFICE: ["a", "b"], other: ["c", 1] } }),
    ];
    expect(readBaseTools(messages)).toEqual({
      ONLYOFFICE: ["a"],
      other: ["c"],
    });
  });

  it("reads nothing from a thread that stored none", () => {
    expect(readBaseTools([user(), user({ contextEntityId: "1" })])).toEqual({});
  });

  it("stores a set next to what the message already keeps", () => {
    const stored = withBaseTools(user({ contextEntityId: "1" }), {
      ONLYOFFICE: ["a"],
    });
    expect(stored.metadata?.custom).toEqual({
      contextEntityId: "1",
      [BASE_TOOLS_KEY]: { ONLYOFFICE: ["a"] },
    });
  });
});
