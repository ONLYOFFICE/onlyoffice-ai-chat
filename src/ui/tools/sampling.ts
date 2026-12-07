import type { ThreadMessageLike } from "@assistant-ui/react";
import { ActionType } from "../../shared/action-type";
import type { McpSampler } from "../../shared/mcp-sampling";
import type { ServerAPI } from "../providers/ApiProvider";

const ACTION_TYPES: readonly string[] = Object.values(ActionType);

/** The text parts of a one-shot answer, joined. */
const textOf = (message: ThreadMessageLike): string => {
  if (typeof message.content === "string") return message.content;
  return message.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");
};

/**
 * Build the {@link McpSampler} that answers a stdio MCP server's
 * `sampling/createMessage` with the widget's own models.
 *
 * The request runs as a one-shot `sendCustom` — the server's system
 * prompt, no thread, nothing stored — against the profile assigned to the
 * action the server named in `metadata.actionType`, or to `Chat` when it
 * named none or one the widget does not know. An empty slot falls back to
 * `Default` the way every other action does.
 *
 * The request's `maxTokens` is not applied: one-shot actions have no
 * output cap of their own, each provider uses its default.
 *
 * @param api - The widget's API surface (in-process engines or host routes).
 * @param entityId - The widget's scope token, for an entity-specific profile.
 * @returns The sampler; it rejects when no profile can serve the action.
 * @see CustomServers.setSampler
 */
const createMcpSampler = (api: ServerAPI, entityId?: string): McpSampler => {
  return async (request) => {
    const actionType =
      request.actionType && ACTION_TYPES.includes(request.actionType)
        ? (request.actionType as ActionType)
        : ActionType.Chat;
    const { profileId, profile } = await api.assignments.resolveForAction(
      actionType,
      entityId
    );
    const answer = await api.ai.sendCustom({
      isStream: false,
      systemPrompt: request.systemPrompt,
      userMessage: {
        role: "user",
        content: [{ type: "text", text: request.text }],
      },
      profileId,
    });
    return {
      text: textOf(answer as ThreadMessageLike),
      model: profile.modelId,
    };
  };
};

export { createMcpSampler };
