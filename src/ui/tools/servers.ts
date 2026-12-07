import type { ChatEventBus } from "../providers/EventsProvider";
import type { PlatformAdapter } from "../providers/PlatformProvider/types";
import type { TMCPItem } from "../../types";
import type { McpSampler } from "../../shared/mcp-sampling";
import logger from "../../shared/logger";
import { stripToolIntent } from "../../shared/tool-intent";
import type { ToolCallOptions } from "../../shared/tool-progress";
import { CustomServers } from "./sources/CustomServers";
import { HostToolSource } from "./sources/HostToolSource";

/**
 * UI-side aggregator over the *external* tool providers — the host
 * (`hostToolSource`) and the user's MCP servers (`customServers`).
 *
 * Built-in tools (web-search, image-generation) are sourced and
 * dispatched in [`core/services/web-search`](../../core/services/web-search/source.ts)
 * and [`core/services/ai/sources/image-generation`](../../core/services/ai/sources/image-generation.ts);
 * web-search configuration persistence runs through
 * [`api.webSearch`](../providers/ApiProvider/web-search.ts).
 */
class Servers {
  hostToolSource: HostToolSource;
  customServers: CustomServers;

  constructor(platform: PlatformAdapter, eventBus: ChatEventBus) {
    this.hostToolSource = new HostToolSource();
    this.customServers = new CustomServers(platform, eventBus);
  }

  getTools = async () => {
    const [hostToolsByGroup, customServersTools] = await Promise.all([
      this.hostToolSource.getToolsByGroup(),
      this.customServers.getTools(),
    ]);

    const items: Record<string, TMCPItem[]> = {
      ...hostToolsByGroup,
      ...customServersTools,
    };

    return items;
  };

  /**
   * Per-server MCP `initialize` instructions, keyed by server type. Only
   * the user's MCP servers have any: host tools are plain functions with
   * no handshake behind them.
   */
  getToolInstructions = (): Record<string, string> => {
    return this.customServers.getInstructions();
  };

  /**
   * Run a host or MCP tool and return its result as the string the model
   * gets back. Never throws: a failure — an MCP call that timed out, a
   * JSON-RPC error, a server that exited or is not running — comes back
   * as a stringified `{ error }` payload, the same shape host tools and
   * the engine's "not available" answer use. The caller resumes the turn
   * with it, so the model sees the failure and can retry or tell the
   * user, instead of the round ending silently with a result-less call.
   */
  callTools = async (
    type: string,
    name: string,
    args: Record<string, unknown>,
    options?: ToolCallOptions
  ) => {
    // Strip the synthetic `aiChatIntent` arg before it reaches the real tool.
    const cleanArgs = stripToolIntent(args);
    // Options go along only when set (progress on), so a source sees the
    // same call shape as before.
    if (this.hostToolSource.getGroupIds().includes(type)) {
      return options
        ? this.hostToolSource.callTool(name, cleanArgs, options)
        : this.hostToolSource.callTool(name, cleanArgs);
    }
    try {
      return options
        ? await this.customServers.callToolFromMCP(
            type,
            name,
            cleanArgs,
            options
          )
        : await this.customServers.callToolFromMCP(type, name, cleanArgs);
    } catch (error) {
      // A call cancelled through `options.signal` is not a tool failure:
      // it goes up, so the caller knows it was stopped.
      if (options?.signal?.aborted) throw error;
      const message = error instanceof Error ? error.message : String(error);
      logger.warn("[mcp] tool call failed", { type, name, error: message });
      return JSON.stringify({ error: message });
    }
  };

  /**
   * Convert a model-emitted tool name to the bare name its source expects:
   * strips the `${type}_` qualifier, except for host groups that emit bare
   * names (`qualifyNames: false`), where the emitted name IS the bare name.
   */
  toBareName = (type: string, name: string) => {
    if (this.hostToolSource.emitsBareNames(type)) {
      return name;
    }
    return name.replace(`${type}_`, "");
  };

  getServerType = (name: string) => {
    // Exact emitted-name lookup first: covers `qualifyNames: false` groups,
    // whose tool names carry no group prefix.
    const owner = this.hostToolSource.getGroupIdForEmittedName(name);
    if (owner) {
      return owner;
    }
    for (const groupId of this.hostToolSource.getGroupIds()) {
      if (name.startsWith(`${groupId}_`)) {
        return groupId;
      }
    }
    return this.customServers.getServerType(name);
  };

  setCustomServers = (servers: {
    mcpServers: Record<string, Record<string, unknown>>;
  }) => {
    this.customServers.setCustomServers(servers);
  };

  startCustomServers = () => {
    this.customServers.startCustomServers();
  };

  /** Wait until every configured custom server is ready or stopped, bounded by `timeoutMs`. */
  waitUntilCustomServersReady = (timeoutMs?: number): Promise<void> => {
    return this.customServers.waitUntilReady(timeoutMs);
  };

  restartCustomServer = (type: string) => {
    this.customServers.restartCustomServer(type);
  };

  deleteCustomServer = (type: string) => {
    this.customServers.deleteCustomServer(type);
  };

  /**
   * Give the stdio MCP servers a model to ask: with a sampler set, the
   * client advertises `sampling` and answers `sampling/createMessage`.
   * Call before the servers are started.
   */
  setSampler = (sampler: McpSampler | undefined) => {
    this.customServers.setSampler(sampler);
  };

  /**
   * Tear down all custom MCP servers — terminate stdio child processes and
   * close HTTP MCP sessions. Call on widget unmount to avoid orphaning
   * processes and stateful sessions. Host tools require no teardown.
   */
  dispose = () => {
    this.customServers.dispose();
  };

  getHostToolGroupIds = (): string[] => {
    return this.hostToolSource.getGroupIds();
  };

  getHostToolGroupDisplayName = (groupId: string): string => {
    return this.hostToolSource.getGroupDisplayName(groupId);
  };

  getCustomServers = () => {
    return this.customServers.customServers;
  };

  getCustomServersStoped = () => {
    return this.customServers.stoppedCustomServers;
  };

  getCustomServersLogs = () => {
    return this.customServers.customServersLogs;
  };
}

export default Servers;
