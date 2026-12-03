import { describe, expect, it, vi } from "vitest";
import type { ServerAPI } from "../../providers/ApiProvider";
import { createMcpSampler } from "../sampling";

const makeApi = () => {
  const resolveForAction = vi.fn().mockResolvedValue({
    profileId: "p1",
    profile: { modelId: "model-x" },
  });
  const sendCustom = vi.fn().mockResolvedValue({
    role: "assistant",
    content: [{ type: "text", text: "answer" }],
  });
  const api = {
    assignments: { resolveForAction },
    ai: { sendCustom },
  } as unknown as ServerAPI;
  return { api, resolveForAction, sendCustom };
};

describe("createMcpSampler", () => {
  it("runs a one-shot custom request on the profile of the named action", async () => {
    const { api, resolveForAction, sendCustom } = makeApi();
    const sampler = createMcpSampler(api, "entity-1");

    const reply = await sampler({
      systemPrompt: "Translate",
      text: "Hi",
      actionType: "Translation",
    });

    expect(resolveForAction).toHaveBeenCalledWith("Translation", "entity-1");
    expect(sendCustom).toHaveBeenCalledWith({
      isStream: false,
      systemPrompt: "Translate",
      userMessage: { role: "user", content: [{ type: "text", text: "Hi" }] },
      profileId: "p1",
    });
    expect(reply).toEqual({ text: "answer", model: "model-x" });
  });

  it("falls back to Chat for a missing or unknown action type", async () => {
    const { api, resolveForAction } = makeApi();
    const sampler = createMcpSampler(api);

    await sampler({ systemPrompt: "", text: "a" });
    await sampler({ systemPrompt: "", text: "a", actionType: "Nonsense" });

    expect(resolveForAction.mock.calls.map((c) => c[0])).toEqual([
      "Chat",
      "Chat",
    ]);
  });

  it("rejects when no profile can serve the action", async () => {
    const { api, resolveForAction, sendCustom } = makeApi();
    resolveForAction.mockRejectedValue(new Error("No profile assigned"));

    await expect(
      createMcpSampler(api)({ systemPrompt: "", text: "a" })
    ).rejects.toThrow("No profile assigned");
    expect(sendCustom).not.toHaveBeenCalled();
  });
});
