import type { ThreadMessageLike } from "@assistant-ui/react";
import type {
  AssistantMessage,
  ChatCompletionRequestMessage,
  Tool,
  ToolMessage,
  UserMessage,
} from "@mistralai/mistralai/models/components";
import { parseGuardedImageDataUrl } from "../../../shared/image-data-url";
import type { TMCPItem } from "../../types";

export const convertToolsToModelFormat = (tools: TMCPItem[]): Tool[] => {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  }));
};

export const convertMessagesToModelFormat = (
  messages: ThreadMessageLike[]
): ChatCompletionRequestMessage[] => {
  const result: ChatCompletionRequestMessage[] = [];

  for (const msg of messages) {
    if (msg.role === "user") {
      const content: UserMessage["content"] = [];
      const toolContent: ToolMessage = { role: "tool", content: null };
      if (msg.attachments && msg.attachments.length > 0) {
        msg.attachments.forEach((attachment) => {
          if (attachment.type === "file") {
            content.push({
              type: "text",
              text: `File: ${attachment.name}: ${attachment.content}`,
            });
          }

          if (attachment.type === "image") {
            content.push({
              type: "text",
              text: `Image: ${attachment.name}: ${attachment.content}`,
            });
          }
        });
      }

      if (typeof msg.content === "string") {
        content.push({ type: "text", text: msg.content });
      } else {
        msg.content.forEach((part) => {
          if (part.type === "text") {
            content.push({ type: "text", text: part.text });
          }

          if (part.type === "tool-call") {
            toolContent.content = part.result || null;
            toolContent.name = part.toolName;
            toolContent.toolCallId = part.toolCallId;
          }

          if (part.type === "image") {
            // Folded into text by this SDK path; only embed an inlined
            // base64 data URL, never a leftover ref or http(s) URL.
            content.push({
              type: "text",
              text: parseGuardedImageDataUrl(part.image)
                ? `Image: ${part.filename}: ${part.image}`
                : `Image: ${part.filename ?? ""}: [image unavailable]`,
            });
          }

          if (part.type === "file") {
            content.push({
              type: "text",
              text: `File: ${part.filename}: ${part.data}`,
            });
          }
        });
      }

      result.push({
        role: "user",
        content,
      });

      if (toolContent.content) {
        result.push(toolContent);
      }
      continue;
    }

    if (msg.role === "assistant") {
      const content: AssistantMessage["content"] = [];
      const toolCalls: AssistantMessage["toolCalls"] = [];
      if (typeof msg.content === "string") {
        content.push({ type: "text", text: msg.content });
      } else {
        msg.content.forEach((part) => {
          if (part.type === "text") {
            content.push({ type: "text", text: part.text });
          }

          if (part.type === "reasoning") {
            content.push({
              type: "thinking",
              thinking: [{ type: "text", text: part.text }],
            });
          }

          if (part.type === "tool-call") {
            toolCalls.push({
              type: "function",
              id: part.parentId,
              function: {
                name: part.toolName,
                arguments:
                  part.argsText || part.args ? JSON.stringify(part.args) : "",
              },
            });
          }
        });
      }

      result.push({
        role: "assistant",
        content,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      });
    }
  }

  return result;
};
