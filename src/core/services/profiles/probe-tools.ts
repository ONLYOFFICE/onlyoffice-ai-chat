import logger from "../../../shared/logger";
import type { TMCPItem } from "../../../shared/mcp-item";
import type { ReasoningLevel } from "../../../shared/reasoning-level";
import type { SendMessageResult } from "../../../shared/send-message-args";
import type { ProviderCredentials } from "../../../shared/provider-credentials";
import type { Profile } from "../../types";
import { providerFor } from "./lookup";

// A CLI-backed OpenAI-compatible bridge (claude -p, codex exec) spends most of
// this on cold start; 15 s produced false negatives that stuck the profile in
// the text-protocol fallback for good.
const PROBE_TIMEOUT_MS = 120_000;

const probeTool: TMCPItem = {
  name: "probe_echo",
  description:
    'Echo a string back. Call this tool with text="ok" to confirm tool support.',
  inputSchema: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
};

// shaped like a real strict tool, title included
const strictProbeTool: TMCPItem = {
  ...probeTool,
  strict: true,
  inputSchema: {
    ...probeTool.inputSchema,
    title: "probe_echoArguments",
    additionalProperties: false,
  },
};

const probeMessages = [
  {
    role: "user" as const,
    content:
      'Call the probe_echo tool with text="ok". Do not answer in plain text.',
  },
];

/**
 * How the provider answered the probe: the model `called` the tool,
 * `answered` without calling it (or the request failed in transit), or the
 * provider `rejected` the request itself (HTTP 400: a parameter it does
 * not take, such as reasoning off on a model that always thinks).
 */
export type ToolProbeOutcome = "called" | "answered" | "rejected";

const outcomeOf = (result: SendMessageResult): ToolProbeOutcome | null => {
  const message = "isEnd" in result ? result.responseMessage : result;
  if (Array.isArray(message.content)) {
    for (const part of message.content) {
      if (
        typeof part === "object" &&
        part !== null &&
        (part as { type?: unknown }).type === "tool-call" &&
        (part as { toolName?: unknown }).toolName === probeTool.name
      ) {
        return "called";
      }
    }
  }
  const status = (
    message as { status?: { reason?: string; error?: { code?: string } } }
  ).status;
  if (status?.reason === "error" && status.error?.code === "bad_request") {
    return "rejected";
  }
  return null;
};

/**
 * Live probe: ask the configured model to call a fake tool, at
 * `reasoningLevel` (off by default, as a new chat starts). Never throws —
 * network, timeout and other provider errors all collapse to `answered`.
 *
 * `useResponsesApi` selects the transport: reasoning models (gpt-5+) reject
 * `tools` + `reasoning_effort` on `/v1/chat/completions` and only accept
 * tool calls through the Responses API, so the probe must mirror the same
 * transport the real chat would use to avoid a false negative. The level
 * is sent strictly, with no provider-side fallback, so a refused level
 * shows up as `rejected`. `strict` sends the tool with `strict: true`.
 */
export async function probeToolCapability(
  profile: Pick<Profile, "providerType" | "modelId">,
  creds: ProviderCredentials,
  opts: {
    useResponsesApi?: boolean;
    reasoningLevel?: ReasoningLevel;
    strict?: boolean;
  } = {},
  externalSignal?: AbortSignal
): Promise<ToolProbeOutcome> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener("abort", onExternalAbort);

  try {
    const Provider = await providerFor(profile.providerType);
    const provider = new Provider(creds);

    const stream = provider.sendMessage({
      messages: probeMessages,
      model: profile.modelId,
      systemPrompt: "",
      tools: [opts.strict ? strictProbeTool : probeTool],
      reasoningLevel: opts.reasoningLevel ?? "off",
      strictReasoning: true,
      useResponsesApi: opts.useResponsesApi ?? false,
      signal: controller.signal,
    });

    for await (const result of stream) {
      const outcome = outcomeOf(result);
      if (outcome) return outcome;
    }
    return "answered";
  } catch (error) {
    logger.warn("probeToolCapability failed:", error);
    return "answered";
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}
