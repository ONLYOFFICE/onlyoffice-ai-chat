import type { ThreadMessageLike } from "@assistant-ui/react";
import type { TMCPItem } from "./mcp-item";
import type { ReasoningLevel } from "./reasoning-level";

export type SendMessageArgs = {
  messages: ThreadMessageLike[];
  model: string;
  systemPrompt: string;
  tools?: TMCPItem[];
  /**
   * Let the model issue several tool calls in one turn. Off, every
   * provider that has a switch is told to emit one call per turn (the
   * historical behaviour); on, the switch is released and the engine
   * resolves every call the turn carries before the next round.
   * Providers without a switch (Gemini) always allow it.
   */
  parallelToolCalls?: boolean;
  /**
   * Legacy on/off switch for extended thinking. Superseded by
   * {@link reasoningLevel}; when both are set the level wins.
   */
  withReasoning?: boolean;
  /**
   * Depth of extended thinking for this round. Providers clamp it to what
   * the model accepts; `"off"` disables thinking where possible.
   */
  reasoningLevel?: ReasoningLevel;
  /**
   * When `true`, the provider must route the call through OpenAI's
   * Responses API (`/v1/responses`) instead of Chat Completions. Set by
   * the action layer from `profile.useResponsesApi` after the live probe.
   * Providers that do not implement this path may ignore the flag.
   */
  useResponsesApi?: boolean;
  /**
   * Send {@link reasoningLevel} as asked, with no fallback when the provider
   * refuses it. Set by the capability probe, which records the refusal on
   * the profile instead.
   */
  strictReasoning?: boolean;
  signal?: AbortSignal;
};

export type SendMessageResult =
  | ThreadMessageLike
  | { isEnd: true; responseMessage: ThreadMessageLike };
