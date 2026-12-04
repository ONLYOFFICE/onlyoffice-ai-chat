import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEventBus } from "../../providers/EventsProvider";
import type { PlatformAdapter } from "../../providers/PlatformProvider/types";
import logger from "../../../shared/logger";
import { CustomServers } from "../sources/CustomServers";

// =============================================================================
// Mock Setup
// =============================================================================

const mockEventBus = {
  on: vi.fn(),
  off: vi.fn(),
  emit: vi.fn(),
};

const mockFetch = vi.fn();

// Track processes
let processCount = 0;
let lastProcess: {
  start: ReturnType<typeof vi.fn>;
  end: ReturnType<typeof vi.fn>;
  stdin: ReturnType<typeof vi.fn>;
  onprocess: (t: number, message: string) => void;
};

class MockExternalProcess {
  start = vi.fn();
  end = vi.fn();
  stdin = vi.fn();
  onprocess: (t: number, message: string) => void = () => {
    /* noop */
  };

  constructor(_cmd?: string, _env?: Record<string, string>) {
    processCount++;
    lastProcess = Object.assign({} as typeof lastProcess, this);
  }
}

vi.stubGlobal("fetch", mockFetch);

const mockPlatform = {
  process: {
    createProcess: (cmd: string, env?: Record<string, string>) => {
      const p = new MockExternalProcess(cmd, env ?? {});
      return p;
    },
    isAvailable: () => true,
  },
  file: null,
  env: { platform: "desktop" },
  hostTools: null,
};

// Helper to create mock fetch response with text() method
const createMockResponse = (data: unknown, ok = true) => ({
  ok,
  status: ok ? 200 : 500,
  text: () => Promise.resolve(JSON.stringify(data)),
});

// Helper to create mock SSE-formatted response
const createSSEMockResponse = (data: unknown, ok = true) => ({
  ok,
  status: ok ? 200 : 500,
  text: () =>
    Promise.resolve(`event: message\ndata: ${JSON.stringify(data)}\n\n`),
});

describe("CustomServers", () => {
  let customServers: CustomServers;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    processCount = 0;
    customServers = new CustomServers(
      mockPlatform as unknown as PlatformAdapter,
      mockEventBus as unknown as ChatEventBus
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ==========================================================================
  // Constructor
  // ==========================================================================

  describe("constructor", () => {
    it("should initialize with empty state", () => {
      expect(customServers.customServers).toEqual({});
      expect(customServers.startedCustomServers).toEqual({});
      expect(customServers.initedCustomServers).toEqual({});
      expect(customServers.stoppedCustomServers).toEqual([]);
      expect(customServers.tools).toEqual({});
      expect(customServers.httpServers).toEqual({});
    });
  });

  // ==========================================================================
  // setCustomServers
  // ==========================================================================

  describe("setCustomServers", () => {
    it("should set custom servers from config", () => {
      const config = {
        mcpServers: {
          filesystem: { command: "npx", args: ["-y", "mcp-fs"] },
        },
      };

      customServers.setCustomServers(config);

      expect(customServers.customServers).toEqual(config.mcpServers);
    });

    it("should drop entries with neither url nor command (marker configs)", () => {
      customServers.setCustomServers({
        mcpServers: {
          docspace: {},
          filesystem: { command: "npx", args: ["-y", "mcp-fs"] },
          remote: { url: "http://localhost:9000/mcp" },
        },
      });

      expect(Object.keys(customServers.customServers)).toEqual([
        "filesystem",
        "remote",
      ]);
    });
  });

  // ==========================================================================
  // getServerType
  // ==========================================================================

  describe("getServerType", () => {
    it("should return server type from tool name", () => {
      customServers.setCustomServers({
        mcpServers: {
          filesystem: { command: "npx" },
          github: { command: "npx" },
        },
      });

      expect(customServers.getServerType("filesystem_read")).toBe("filesystem");
      expect(customServers.getServerType("github_issue")).toBe("github");
    });

    it("should return empty string for unknown tool", () => {
      expect(customServers.getServerType("unknown_tool")).toBe("");
    });
  });

  // ==========================================================================
  // startCustomServers - Stdio
  // ==========================================================================

  describe("startCustomServers - Stdio", () => {
    it("should start configured servers", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx", args: ["test"] } },
      });

      const countBefore = processCount;
      customServers.startCustomServers();

      expect(processCount).toBeGreaterThan(countBefore);
      expect(lastProcess.start).toHaveBeenCalled();
    });

    it("should pass env variables", () => {
      customServers.setCustomServers({
        mcpServers: {
          test: { command: "cmd", env: { TOKEN: "abc" } },
        },
      });

      customServers.startCustomServers();

      expect(processCount).toBe(1);
    });

    it("should not restart if same command", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx", args: ["test"] } },
      });
      customServers.startCustomServers();
      customServers.startedCustomServers.test = "npx test";

      const countBefore = processCount;
      customServers.startCustomServers();

      expect(processCount).toBe(countBefore);
    });

    it("should initialize logs", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });

      customServers.startCustomServers();

      expect(customServers.customServersLogs.test).toBeDefined();
    });

    it("should end existing process when command changes", () => {
      // Line 234: end existing process when starting with different command
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx", args: ["old-cmd"] } },
      });
      customServers.startCustomServers();

      const oldProcess = customServers.customServersProcesses.test;
      customServers.startedCustomServers.test = "npx old-cmd";

      // Now change the command
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx", args: ["new-cmd"] } },
      });
      customServers.startCustomServers();

      expect(oldProcess.end).toHaveBeenCalled();
    });
  });

  // ==========================================================================
  // startCustomServers - HTTP
  // ==========================================================================

  describe("startCustomServers - HTTP", () => {
    it("should start HTTP server with url config", async () => {
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "init-httpServer",
          result: { capabilities: {} },
        })
      );

      customServers.setCustomServers({
        mcpServers: {
          httpServer: {
            url: "https://api.example.com/mcp",
            headers: { Authorization: "Bearer token" },
          },
        },
      });

      customServers.startCustomServers();

      // Should not create a process for HTTP servers
      expect(processCount).toBe(0);
      expect(customServers.httpServers.httpServer).toBeDefined();
      expect(customServers.httpServers.httpServer.url).toBe(
        "https://api.example.com/mcp"
      );
    });

    it("should not restart HTTP server if same URL", () => {
      customServers.setCustomServers({
        mcpServers: {
          httpServer: { url: "https://api.example.com/mcp" },
        },
      });
      customServers.startedCustomServers.httpServer =
        "https://api.example.com/mcp";
      customServers.httpServers.httpServer = {
        url: "https://api.example.com/mcp",
      };

      customServers.startCustomServers();

      // Should not call fetch for already started server
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("should abort existing HTTP server when URL changes", async () => {
      // Line 206: abort existing connection before starting new one
      const abortController = new AbortController();
      const abortSpy = vi.spyOn(abortController, "abort");

      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "init-httpServer",
          result: { capabilities: {} },
        })
      );

      customServers.httpServers.httpServer = {
        url: "https://old-url.com/mcp",
        abortController,
      };
      customServers.startedCustomServers.httpServer = "https://old-url.com/mcp";

      customServers.setCustomServers({
        mcpServers: {
          httpServer: { url: "https://new-url.com/mcp" },
        },
      });

      customServers.startCustomServers();

      expect(abortSpy).toHaveBeenCalled();
    });

    it("should use platformFetch for HTTP requests", async () => {
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "init-httpServer",
          result: { capabilities: {} },
        })
      );

      customServers.setCustomServers({
        mcpServers: {
          httpServer: { url: "https://api.example.com/mcp" },
        },
      });

      customServers.startCustomServers();

      // Wait for async init
      await vi.runAllTimersAsync();

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.example.com/mcp",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            "Content-Type": "application/json",
          }),
        })
      );
    });
  });

  // ==========================================================================
  // restartCustomServer
  // ==========================================================================

  describe("restartCustomServer - Stdio", () => {
    beforeEach(() => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
    });

    it("should end old and start new process", () => {
      const oldProcess = customServers.customServersProcesses.test;

      customServers.restartCustomServer("test");

      expect(oldProcess.end).toHaveBeenCalled();
      expect(lastProcess.start).toHaveBeenCalled();
    });

    it("should clear tools", () => {
      customServers.tools.test = [
        { name: "t", description: "", inputSchema: {} },
      ];

      customServers.restartCustomServer("test");

      expect(customServers.tools.test).toEqual([]);
    });
  });

  describe("restartCustomServer - HTTP", () => {
    it("should restart HTTP server", async () => {
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "init-httpServer",
          result: { capabilities: {} },
        })
      );

      customServers.setCustomServers({
        mcpServers: {
          httpServer: { url: "https://example.com/mcp" },
        },
      });
      customServers.httpServers.httpServer = {
        url: "https://example.com/mcp",
        abortController: new AbortController(),
      };
      customServers.initedCustomServers.httpServer = true;

      customServers.restartCustomServer("httpServer");

      expect(customServers.initedCustomServers.httpServer).toBe(false);
      expect(customServers.tools.httpServer).toEqual([]);
      expect(mockEventBus.emit).toHaveBeenCalled();
    });

    it("should restart HTTP server without abortController", async () => {
      // Line 267: branch where abortController is undefined
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "init-httpServer",
          result: { capabilities: {} },
        })
      );

      customServers.setCustomServers({
        mcpServers: {
          httpServer: { url: "https://example.com/mcp" },
        },
      });
      customServers.httpServers.httpServer = {
        url: "https://example.com/mcp",
        // No abortController
      };
      customServers.initedCustomServers.httpServer = true;

      customServers.restartCustomServer("httpServer");

      expect(customServers.initedCustomServers.httpServer).toBe(false);
    });

    it("should skip non-matching server type in restart", () => {
      // Line 255: early return when type !== serverType
      customServers.setCustomServers({
        mcpServers: {
          httpServer: { url: "https://example.com/mcp" },
        },
      });

      customServers.restartCustomServer("nonexistent");

      // Should not call fetch because no matching server
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  // ==========================================================================
  // deleteCustomServer
  // ==========================================================================

  describe("deleteCustomServer - Stdio", () => {
    beforeEach(() => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
    });

    it("should clean up all state", () => {
      const proc = customServers.customServersProcesses.test;

      customServers.deleteCustomServer("test");

      expect(proc.end).toHaveBeenCalled();
      expect(customServers.customServersProcesses.test).toBeUndefined();
      expect(customServers.customServers.test).toBeUndefined();
    });

    it("should dispatch tools-changed", () => {
      customServers.deleteCustomServer("test");

      expect(mockEventBus.emit).toHaveBeenCalled();
    });

    it("should delete tools when they exist", () => {
      customServers.tools.test = [
        { name: "tool1", description: "test tool", inputSchema: {} },
      ];

      customServers.deleteCustomServer("test");

      expect(customServers.tools.test).toBeUndefined();
    });
  });

  describe("deleteCustomServer - HTTP", () => {
    it("should clean up HTTP server state", () => {
      const abortController = new AbortController();
      const abortSpy = vi.spyOn(abortController, "abort");

      customServers.httpServers.httpServer = {
        url: "https://example.com/mcp",
        abortController,
      };
      customServers.customServersLogs.httpServer = ["log"];
      customServers.startedCustomServers.httpServer = "https://example.com/mcp";
      customServers.customServers.httpServer = {
        url: "https://example.com/mcp",
      };
      customServers.tools.httpServer = [
        { name: "tool", description: "", inputSchema: {} },
      ];

      customServers.deleteCustomServer("httpServer");

      expect(abortSpy).toHaveBeenCalled();
      expect(customServers.httpServers.httpServer).toBeUndefined();
      expect(customServers.customServersLogs.httpServer).toBeUndefined();
      expect(customServers.startedCustomServers.httpServer).toBeUndefined();
      expect(customServers.tools.httpServer).toBeUndefined();
    });

    it("should clean up HTTP server without abortController", () => {
      // Line 321: branch where abortController is undefined
      customServers.httpServers.httpServer = {
        url: "https://example.com/mcp",
        // No abortController
      };
      customServers.customServersLogs.httpServer = ["log"];

      customServers.deleteCustomServer("httpServer");

      expect(customServers.httpServers.httpServer).toBeUndefined();
    });
  });

  // ==========================================================================
  // onProcess
  // ==========================================================================

  describe("onProcess", () => {
    beforeEach(() => {
      customServers.customServersLogs.test = [];
    });

    it("should log stdout (type 0)", () => {
      customServers.onProcess("test", 0, "message");

      expect(customServers.customServersLogs.test[0]).toContain("message");
    });

    it("should log stderr (type 1)", () => {
      customServers.onProcess("test", 1, "error");

      expect(customServers.customServersLogs.test[0]).toContain("error");
    });

    it("should mark stopped on type 2", () => {
      customServers.onProcess("test", 2, "stopped");

      expect(customServers.stoppedCustomServers).toContain("test");
    });

    it("should handle init response", () => {
      const msg = JSON.stringify({
        jsonrpc: "2.0",
        id: "init-test",
        result: {},
      });

      customServers.onProcess("test", 0, msg);

      expect(customServers.initedCustomServers.test).toBe(true);
    });

    it("should remove server from stoppedCustomServers on init response", () => {
      // Add server to stopped list first (line 111)
      customServers.stoppedCustomServers = ["test", "other"];

      const msg = JSON.stringify({
        jsonrpc: "2.0",
        id: "init-test",
        result: {},
      });

      customServers.onProcess("test", 0, msg);

      expect(customServers.stoppedCustomServers).not.toContain("test");
      expect(customServers.stoppedCustomServers).toContain("other");
    });

    it("should handle tools response", () => {
      const msg = JSON.stringify({
        jsonrpc: "2.0",
        id: "tools-test-123",
        result: { tools: [{ name: "tool1" }] },
      });

      customServers.onProcess("test", 0, msg);

      expect(customServers.tools.test).toEqual([{ name: "tool1" }]);
    });

    it("should handle unknown message type (default case)", () => {
      customServers.onProcess("test", 99, "unknown message");

      expect(customServers.customServersLogs.test).toEqual([]);
    });

    it("should capture initialize instructions", () => {
      const msg = JSON.stringify({
        jsonrpc: "2.0",
        id: "init-test",
        result: { instructions: "Prefer bulk endpoints." },
      });

      customServers.onProcess("test", 0, msg);

      expect(customServers.getInstructions()).toEqual({
        test: "Prefer bulk endpoints.",
      });
    });

    it("should drop stale instructions when a re-init omits them", () => {
      customServers.onProcess(
        "test",
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: "init-test",
          result: { instructions: "Old text." },
        })
      );

      customServers.onProcess(
        "test",
        0,
        JSON.stringify({ jsonrpc: "2.0", id: "init-test", result: {} })
      );

      expect(customServers.getInstructions()).toEqual({});
    });

    it("should ignore blank instructions", () => {
      const msg = JSON.stringify({
        jsonrpc: "2.0",
        id: "init-test",
        result: { instructions: "   " },
      });

      customServers.onProcess("test", 0, msg);

      expect(customServers.getInstructions()).toEqual({});
    });
  });

  // ==========================================================================
  // initCustomServer (Stdio)
  // ==========================================================================

  describe("initCustomServer", () => {
    const methodsSent = (stdinMock: ReturnType<typeof vi.fn>) =>
      stdinMock.mock.calls.map((c: string[]) => JSON.parse(c[0]).method);

    it("should send the first init request right away", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();

      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;
      expect(methodsSent(stdinMock)).toEqual(["initialize"]);
    });

    it("should re-send init while unanswered", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();

      vi.advanceTimersByTime(2000);

      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;
      expect(methodsSent(stdinMock)).toEqual([
        "initialize",
        "initialize",
        "initialize",
      ]);
    });

    it("should return early if no process", () => {
      customServers.initCustomServer("nonexistent");
      // Should not throw
    });

    it("should list tools on the init answer and stop retrying", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;

      customServers.onProcess(
        "test",
        0,
        JSON.stringify({ jsonrpc: "2.0", id: "init-test", result: {} })
      );

      // No timer tick needed for the listing.
      expect(methodsSent(stdinMock)).toEqual([
        "initialize",
        "notifications/initialized",
        "tools/list",
      ]);

      vi.advanceTimersByTime(3000);
      expect(methodsSent(stdinMock)).toHaveLength(3);
    });

    it("should hold a refresh waiter through the re-initialize a refused listing starts", async () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;
      const send = (msg: object) =>
        customServers.onProcess(
          "test",
          0,
          JSON.stringify({ jsonrpc: "2.0", ...msg })
        );
      const lastListId = () =>
        stdinMock.mock.calls
          .map((c: string[]) => JSON.parse(c[0]))
          .filter((m: { method?: string }) => m.method === "tools/list")
          .at(-1).id as string;

      send({ id: "init-test", result: {} });
      let released = false;
      void customServers
        .waitForToolsRefresh("test", 60_000)
        .then(() => (released = true));

      // The listing is refused: the handshake runs again.
      send({
        id: lastListId(),
        error: { code: -32602, message: "no session" },
      });
      await Promise.resolve();
      expect(released).toBe(false);
      expect(methodsSent(stdinMock).at(-1)).toBe("initialize");

      send({ id: "init-test", result: {} });
      await Promise.resolve();
      expect(released).toBe(false);

      send({ id: lastListId(), result: { tools: [] } });
      await Promise.resolve();
      expect(released).toBe(true);
    });

    it("should release a refresh waiter when the re-initialize is refused", async () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;
      const send = (msg: object) =>
        customServers.onProcess(
          "test",
          0,
          JSON.stringify({ jsonrpc: "2.0", ...msg })
        );
      send({ id: "init-test", result: {} });
      const listId = JSON.parse(stdinMock.mock.calls.at(-1)![0]).id as string;
      let released = false;
      void customServers
        .waitForToolsRefresh("test", 60_000)
        .then(() => (released = true));

      send({ id: listId, error: { code: -32602, message: "no session" } });
      send({ id: "init-test", error: { code: -32600, message: "nope" } });
      await Promise.resolve();
      expect(released).toBe(true);
    });

    it("should ignore a duplicate init answer", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;
      const initAnswer = JSON.stringify({
        jsonrpc: "2.0",
        id: "init-test",
        result: {},
      });

      customServers.onProcess("test", 0, `${initAnswer}\n${initAnswer}\n`);

      expect(methodsSent(stdinMock)).toEqual([
        "initialize",
        "notifications/initialized",
        "tools/list",
      ]);
    });

    it("should stop retrying a process that was replaced by a restart", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      const oldStdin = customServers.customServersProcesses.test
        .stdin as unknown as ReturnType<typeof vi.fn>;

      customServers.restartCustomServer("test");
      vi.advanceTimersByTime(3000);

      expect(methodsSent(oldStdin)).toEqual(["initialize"]);
    });
  });

  // ==========================================================================
  // initHttpServer
  // ==========================================================================

  describe("initHttpServer", () => {
    it("should send initialize request to HTTP server", async () => {
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "init-httpTest",
          result: { capabilities: {} },
        })
      );

      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
        headers: { "X-Custom": "header" },
      };
      customServers.customServersLogs.httpTest = [];

      await customServers.initHttpServer("httpTest");

      expect(mockFetch).toHaveBeenCalledWith(
        "https://example.com/mcp",
        expect.objectContaining({
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Custom": "header",
            Accept: "application/json, text/event-stream",
          },
        })
      );

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.method).toBe("initialize");
    });

    it("should mark server as initialized on success", async () => {
      mockFetch
        .mockResolvedValueOnce(
          createMockResponse({
            jsonrpc: "2.0",
            id: "init-httpTest",
            result: { capabilities: {} },
          })
        )
        .mockResolvedValueOnce(
          createMockResponse({
            jsonrpc: "2.0",
            id: "tools-httpTest-123",
            result: { tools: [] },
          })
        );

      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
      };
      customServers.customServersLogs.httpTest = [];

      await customServers.initHttpServer("httpTest");

      expect(customServers.initedCustomServers.httpTest).toBe(true);
    });

    it("should capture initialize instructions from an HTTP server", async () => {
      mockFetch
        .mockResolvedValueOnce(
          createMockResponse({
            jsonrpc: "2.0",
            id: "init-httpTest",
            result: {
              capabilities: {},
              instructions: "Call search before create.",
            },
          })
        )
        // notifications/initialized
        .mockResolvedValueOnce(new Response(null, { status: 202 }))
        .mockResolvedValueOnce(
          createMockResponse({
            jsonrpc: "2.0",
            id: "tools-httpTest-123",
            result: { tools: [] },
          })
        );

      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
      };
      customServers.customServersLogs.httpTest = [];

      await customServers.initHttpServer("httpTest");

      expect(customServers.getInstructions()).toEqual({
        httpTest: "Call search before create.",
      });
    });

    it("should handle HTTP error during init", async () => {
      mockFetch.mockResolvedValue(createMockResponse({}, false));

      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
      };
      customServers.customServersLogs.httpTest = [];

      await customServers.initHttpServer("httpTest");

      expect(customServers.stoppedCustomServers).toContain("httpTest");
    });

    it("should return early if no server", async () => {
      await customServers.initHttpServer("nonexistent");
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("should remove server from stoppedCustomServers on HTTP init", async () => {
      // Lines 385-386: filter stoppedCustomServers on successful init
      mockFetch
        .mockResolvedValueOnce(
          createMockResponse({
            jsonrpc: "2.0",
            id: "init-httpTest",
            result: { capabilities: {} },
          })
        )
        .mockResolvedValueOnce(
          createMockResponse({
            jsonrpc: "2.0",
            id: "tools-httpTest-123",
            result: { tools: [] },
          })
        );

      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
      };
      customServers.customServersLogs.httpTest = [];
      customServers.stoppedCustomServers = ["httpTest", "other"];

      await customServers.initHttpServer("httpTest");

      expect(customServers.stoppedCustomServers).not.toContain("httpTest");
      expect(customServers.stoppedCustomServers).toContain("other");
    });

    it("should parse SSE-formatted response", async () => {
      // Lines 49-52: SSE data: parsing
      mockFetch
        .mockResolvedValueOnce(
          createSSEMockResponse({
            jsonrpc: "2.0",
            id: "init-httpTest",
            result: { capabilities: {} },
          })
        )
        .mockResolvedValueOnce(
          createSSEMockResponse({
            jsonrpc: "2.0",
            id: "tools-httpTest-123",
            result: { tools: [{ name: "sse-tool" }] },
          })
        );

      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
      };
      customServers.customServersLogs.httpTest = [];

      await customServers.initHttpServer("httpTest");

      expect(customServers.initedCustomServers.httpTest).toBe(true);
    });

    it("should not initialize if response id does not match", async () => {
      // Line 383: branch where msg.id doesn't include init-${type}
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "wrong-id",
          result: { capabilities: {} },
        })
      );

      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
      };
      customServers.customServersLogs.httpTest = [];

      await customServers.initHttpServer("httpTest");

      // Should not be marked as initialized
      expect(customServers.initedCustomServers.httpTest).toBeFalsy();
    });

    it("should not initialize if response is not jsonrpc 2.0", async () => {
      // Line 383: branch where msg.jsonrpc !== "2.0"
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "1.0",
          id: "init-httpTest",
          result: { capabilities: {} },
        })
      );

      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
      };
      customServers.customServersLogs.httpTest = [];

      await customServers.initHttpServer("httpTest");

      // Should not be marked as initialized
      expect(customServers.initedCustomServers.httpTest).toBeFalsy();
    });
  });

  // ==========================================================================
  // getToolsFromHttpMCP
  // ==========================================================================

  describe("getToolsFromHttpMCP", () => {
    it("should handle HTTP error when getting tools", async () => {
      // Line 463: throw error on non-ok HTTP response
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      mockFetch.mockResolvedValue({
        ok: false,
        status: 404,
        text: () => Promise.resolve("Not found"),
      });

      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
      };
      customServers.customServersLogs.httpTest = [];

      await customServers.getToolsFromHttpMCP("httpTest");

      // Line 473: console.error should be called
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining("Error getting tools from HTTP MCP server"),
        "Error: HTTP 404"
      );

      consoleErrorSpy.mockRestore();
    });

    it("should handle network error when getting tools", async () => {
      // Line 473: catch block for network errors
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      mockFetch.mockRejectedValue(new Error("Network failure"));

      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
      };
      customServers.customServersLogs.httpTest = [];

      await customServers.getToolsFromHttpMCP("httpTest");

      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });

    it("should return early if server not found", async () => {
      await customServers.getToolsFromHttpMCP("nonexistent");
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  // ==========================================================================
  // getToolsFromMCP (Stdio)
  // ==========================================================================

  describe("getToolsFromMCP", () => {
    it("should handle stdin error when getting tools", async () => {
      // Line 496: catch block for stdin errors
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();

      const proc = customServers.customServersProcesses.test;
      (proc.stdin as ReturnType<typeof vi.fn>).mockImplementation(() => {
        throw new Error("stdin error");
      });

      await customServers.getToolsFromMCP("test");

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining("Error getting tools from MCP server"),
        "Error: stdin error"
      );

      consoleErrorSpy.mockRestore();
    });
  });

  // ==========================================================================
  // callToolFromMCP - Stdio
  // ==========================================================================

  describe("callToolFromMCP - Stdio", () => {
    beforeEach(() => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      customServers.tools.test = [
        { name: "read_file", description: "Read", inputSchema: {} },
      ];
    });

    it("should throw if server not running", async () => {
      customServers.customServersProcesses = {};

      await expect(
        customServers.callToolFromMCP("test", "read_file", {})
      ).rejects.toThrow("MCP server test is not running");
    });

    it("should throw if tool not found", async () => {
      await expect(
        customServers.callToolFromMCP("test", "unknown", {})
      ).rejects.toThrow("Tool unknown not found");
    });

    it("should send tool call and resolve on response", async () => {
      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;

      const promise = customServers.callToolFromMCP("test", "read_file", {
        path: "/test",
      });

      // The `initialize` sent on start precedes it: the call is the last write.
      const msg = stdinMock.mock.calls[stdinMock.mock.calls.length - 1][0];
      const parsed = JSON.parse(msg.trim());

      proc.onprocess(
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          result: { content: "data" },
        })
      );

      const result = await promise;
      expect(result).toBe(JSON.stringify({ content: "data" }));
    });

    it("should timeout after 30 seconds", async () => {
      const promise = customServers.callToolFromMCP("test", "read_file", {});

      vi.advanceTimersByTime(30000);

      await expect(promise).rejects.toThrow("Timeout");
    });

    it("should reject pending tool call on error response", async () => {
      const promise = customServers.callToolFromMCP("test", "read_file", {});

      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as ReturnType<typeof vi.fn>;
      // The `initialize` sent on start precedes it: the call is the last write.
      const msg = stdinMock.mock.calls[stdinMock.mock.calls.length - 1][0];
      const parsed = JSON.parse(msg.trim());

      proc.onprocess(
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          error: { code: -32000, message: "Tool failed" },
        })
      );

      await expect(promise).rejects.toThrow("Tool failed");
    });
  });

  describe("callToolFromMCP progress", () => {
    beforeEach(() => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      customServers.tools.test = [
        { name: "read_file", description: "Read", inputSchema: {} },
      ];
      customServers.httpServers.httpTest = { url: "https://example.com/mcp" };
      customServers.tools.httpTest = [
        { name: "search", description: "Search", inputSchema: {} },
      ];
      customServers.customServersLogs.httpTest = [];
    });

    // The `initialize` the process is greeted with goes out first, so the
    // call is looked up by method rather than by position.
    const sentRequest = () => {
      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;
      return stdinMock.mock.calls
        .map(([line]) => JSON.parse((line as string).trim()))
        .find((msg) => msg.method === "tools/call");
    };

    const progress = (token: string, value: number, message?: string) =>
      JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/progress",
        params: { progressToken: token, progress: value, message },
      });

    const stdinMessages = () => {
      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;
      return stdinMock.mock.calls.map(([line]) => JSON.parse(line.trim()));
    };

    it("routes a stdio server's progress to the call that asked for it", async () => {
      const onprogress = vi.fn();
      const promise = customServers.callToolFromMCP(
        "test",
        "read_file",
        {},
        { onprogress }
      );
      const request = sentRequest();
      expect(request.params._meta).toEqual({ progressToken: request.id });

      const proc = customServers.customServersProcesses.test;
      proc.onprocess(0, progress(request.id, 1, "Reading"));
      proc.onprocess(0, progress("someone-else", 1, "Other"));
      proc.onprocess(
        0,
        JSON.stringify({ jsonrpc: "2.0", id: request.id, result: {} })
      );
      await promise;
      proc.onprocess(0, progress(request.id, 2, "Too late"));

      expect(onprogress.mock.calls).toEqual([
        [{ progress: 1, message: "Reading" }],
      ]);
    });

    it("restarts the wait on progress", async () => {
      const promise = customServers.callToolFromMCP(
        "test",
        "read_file",
        {},
        { onprogress: vi.fn() }
      );
      const request = sentRequest();
      const proc = customServers.customServersProcesses.test;

      vi.advanceTimersByTime(25000);
      proc.onprocess(0, progress(request.id, 1, "Still going"));
      vi.advanceTimersByTime(25000);
      proc.onprocess(
        0,
        JSON.stringify({ jsonrpc: "2.0", id: request.id, result: {} })
      );

      await expect(promise).resolves.toBe("{}");
    });

    it("gives up at the overall ceiling despite progress and cancels the request", async () => {
      const promise = customServers.callToolFromMCP(
        "test",
        "read_file",
        {},
        { onprogress: vi.fn() }
      );
      const request = sentRequest();
      const proc = customServers.customServersProcesses.test;
      const rejected = expect(promise).rejects.toThrow("Timeout");

      for (let i = 1; i <= 25; i++) {
        vi.advanceTimersByTime(25000);
        proc.onprocess(0, progress(request.id, i, `step ${i}`));
      }

      await rejected;
      expect(stdinMessages().at(-1)).toEqual({
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId: request.id, reason: "Request timed out" },
      });
    });

    it("runs past the default ceiling up to the caller's maxTimeoutMs", async () => {
      const promise = customServers.callToolFromMCP(
        "test",
        "read_file",
        {},
        { onprogress: vi.fn(), maxTimeoutMs: 20 * 60 * 1000 }
      );
      const request = sentRequest();
      const proc = customServers.customServersProcesses.test;
      let settled = false;
      const rejected = expect(
        promise.finally(() => {
          settled = true;
        })
      ).rejects.toThrow("Timeout");

      // 12.5 minutes of steady progress: past the default 10.
      for (let i = 1; i <= 30; i++) {
        vi.advanceTimersByTime(25000);
        proc.onprocess(0, progress(request.id, i, `step ${i}`));
      }
      await Promise.resolve();
      expect(settled).toBe(false);

      // On to 20 minutes: the caller's own ceiling ends it.
      for (let i = 31; i <= 49; i++) {
        vi.advanceTimersByTime(25000);
        proc.onprocess(0, progress(request.id, i, `step ${i}`));
      }

      await rejected;
      expect(stdinMessages().at(-1)).toEqual({
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId: request.id, reason: "Request timed out" },
      });
    });

    it("still gives a silent call up after 30 seconds under a longer maxTimeoutMs", async () => {
      const promise = customServers.callToolFromMCP(
        "test",
        "read_file",
        {},
        { onprogress: vi.fn(), maxTimeoutMs: 60 * 60 * 1000 }
      );
      const rejected = expect(promise).rejects.toThrow("Timeout");
      vi.advanceTimersByTime(30000);
      await rejected;
    });

    it("keeps the default ceiling for a maxTimeoutMs that is no duration", async () => {
      const promise = customServers.callToolFromMCP(
        "test",
        "read_file",
        {},
        { onprogress: vi.fn(), maxTimeoutMs: 0 }
      );
      const request = sentRequest();
      const proc = customServers.customServersProcesses.test;
      let settled = false;
      const rejected = expect(
        promise.finally(() => {
          settled = true;
        })
      ).rejects.toThrow("Timeout");

      vi.advanceTimersByTime(25000);
      proc.onprocess(0, progress(request.id, 1, "step 1"));
      await Promise.resolve();
      expect(settled).toBe(false);
      for (let i = 2; i <= 25; i++) {
        vi.advanceTimersByTime(25000);
        proc.onprocess(0, progress(request.id, i, `step ${i}`));
      }
      await rejected;
    });

    it("drops a call whose request could not be written, without cancelling it", async () => {
      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;
      stdinMock.mockImplementationOnce(() => {
        throw new Error("pipe closed");
      });

      await expect(
        customServers.callToolFromMCP(
          "test",
          "read_file",
          {},
          {
            onprogress: vi.fn(),
          }
        )
      ).rejects.toThrow("pipe closed");
      vi.advanceTimersByTime(60000);

      const methods = stdinMock.mock.calls
        .slice(1)
        .map(([line]) => JSON.parse(String(line).trim()).method);
      expect(methods).not.toContain("notifications/cancelled");
    });

    it("sends no progress token to a stdio server without a callback", () => {
      void customServers.callToolFromMCP("test", "read_file", {});
      expect(sentRequest().params._meta).toBeUndefined();
    });

    it("reports an HTTP server's streamed progress", async () => {
      mockFetch.mockImplementation(async (_url: string, init: RequestInit) => {
        const { id } = JSON.parse(init.body as string);
        const sse = [
          progress(id, 0.5, "Searching"),
          JSON.stringify({ jsonrpc: "2.0", id, result: { hits: 1 } }),
        ]
          .map((m) => `data: ${m}\n\n`)
          .join("");
        return new Response(sse, {
          headers: { "Content-Type": "text/event-stream" },
        });
      });
      const onprogress = vi.fn();

      const result = await customServers.callToolFromMCP(
        "httpTest",
        "search",
        {},
        { onprogress }
      );

      expect(result).toBe(JSON.stringify({ hits: 1 }));
      expect(onprogress.mock.calls).toEqual([
        [{ progress: 0.5, message: "Searching" }],
      ]);
    });

    describe("call options", () => {
      const answer = (id: string) =>
        customServers.customServersProcesses.test.onprocess(
          0,
          JSON.stringify({ jsonrpc: "2.0", id, result: {} })
        );
      const httpBody = () =>
        JSON.parse(mockFetch.mock.calls.at(-1)?.[1].body as string);
      const httpAnswer = () =>
        mockFetch.mockImplementation(async (_url: string, init: RequestInit) =>
          createMockResponse({
            jsonrpc: "2.0",
            id: JSON.parse(init.body as string).id,
            result: {},
          })
        );

      it("merges meta with the progress token on stdio", async () => {
        const promise = customServers.callToolFromMCP(
          "test",
          "read_file",
          {},
          { onprogress: vi.fn(), meta: { scenario: true, progressToken: "x" } }
        );
        const request = sentRequest();
        expect(request.params._meta).toEqual({
          scenario: true,
          progressToken: request.id,
        });
        answer(request.id);
        await promise;
      });

      it("sends meta alone on stdio when no progress is asked", async () => {
        const promise = customServers.callToolFromMCP(
          "test",
          "read_file",
          {},
          { meta: { scenario: true } }
        );
        const request = sentRequest();
        expect(request.params._meta).toEqual({ scenario: true });
        answer(request.id);
        await promise;
      });

      it("merges meta with the progress token over HTTP", async () => {
        httpAnswer();
        await customServers.callToolFromMCP(
          "httpTest",
          "search",
          {},
          { onprogress: vi.fn(), meta: { scenario: true } }
        );
        const body = httpBody();
        expect(body.params._meta).toEqual({
          scenario: true,
          progressToken: body.id,
        });
      });

      it("calls an unlisted stdio tool only when asked to", async () => {
        await expect(
          customServers.callToolFromMCP("test", "hidden", {})
        ).rejects.toThrow("Tool hidden not found");

        const promise = customServers.callToolFromMCP(
          "test",
          "hidden",
          {},
          { unlisted: true }
        );
        const request = sentRequest();
        expect(request.params.name).toBe("hidden");
        answer(request.id);
        await expect(promise).resolves.toBe("{}");
      });

      it("calls an unlisted HTTP tool only when asked to", async () => {
        httpAnswer();
        await expect(
          customServers.callToolFromMCP("httpTest", "hidden", {})
        ).rejects.toThrow("Tool hidden not found");
        await expect(
          customServers.callToolFromMCP(
            "httpTest",
            "hidden",
            {},
            { unlisted: true }
          )
        ).resolves.toBe("{}");
        expect(httpBody().params.name).toBe("hidden");
      });

      it("cancels a stdio call on abort", async () => {
        const controller = new AbortController();
        const promise = customServers.callToolFromMCP(
          "test",
          "read_file",
          {},
          { signal: controller.signal }
        );
        const request = sentRequest();
        const rejected = expect(promise).rejects.toMatchObject({
          name: "AbortError",
        });
        controller.abort();
        await rejected;

        expect(stdinMessages().at(-1)).toEqual({
          jsonrpc: "2.0",
          method: "notifications/cancelled",
          params: { requestId: request.id, reason: "Request cancelled" },
        });
        // The wait is over: nothing times out later.
        vi.advanceTimersByTime(60000);
        expect(
          stdinMessages().filter(
            (msg) => msg.method === "notifications/cancelled"
          )
        ).toHaveLength(1);
      });

      it("does not send a stdio call whose signal is already aborted", async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(
          customServers.callToolFromMCP(
            "test",
            "read_file",
            {},
            { signal: controller.signal }
          )
        ).rejects.toMatchObject({ name: "AbortError" });
        expect(sentRequest()).toBeUndefined();
      });

      it("passes the signal to an HTTP call and rejects with AbortError", async () => {
        const controller = new AbortController();
        mockFetch.mockImplementation(
          (_url: string, init: RequestInit) =>
            new Promise((_resolve, reject) => {
              init.signal?.addEventListener("abort", () =>
                reject(new Error("fetch failed"))
              );
            })
        );
        const promise = customServers.callToolFromMCP(
          "httpTest",
          "search",
          {},
          { signal: controller.signal }
        );
        const rejected = expect(promise).rejects.toMatchObject({
          name: "AbortError",
        });
        await Promise.resolve();
        expect(mockFetch.mock.calls.at(-1)?.[1].signal).toBe(controller.signal);
        controller.abort();
        await rejected;
      });
    });
  });

  // ==========================================================================
  // callToolFromMCP - HTTP
  // ==========================================================================

  describe("callToolFromMCP - HTTP", () => {
    beforeEach(() => {
      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
        headers: { Authorization: "Bearer token" },
      };
      customServers.tools.httpTest = [
        { name: "search", description: "Search", inputSchema: {} },
      ];
      customServers.customServersLogs.httpTest = [];
    });

    it("should throw if HTTP server not running", async () => {
      customServers.httpServers = {};

      // When httpServers is empty, it falls through to stdio path
      await expect(
        customServers.callToolFromMCP("httpTest", "search", {})
      ).rejects.toThrow("MCP server httpTest is not running");
    });

    it("should throw if tool not found on HTTP server", async () => {
      await expect(
        customServers.callToolFromMCP("httpTest", "unknown", {})
      ).rejects.toThrow("Tool unknown not found");
    });

    it("should send tool call via fetch", async () => {
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "call-httpTest-search-123",
          result: { results: ["item1"] },
        })
      );

      const result = await customServers.callToolFromMCP("httpTest", "search", {
        query: "test",
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "https://example.com/mcp",
        expect.objectContaining({
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer token",
            Accept: "application/json, text/event-stream",
          },
        })
      );

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.method).toBe("tools/call");
      expect(body.params.name).toBe("search");
      expect(body.params.arguments).toEqual({ query: "test" });

      expect(result).toBe(JSON.stringify({ results: ["item1"] }));
    });

    it("should handle HTTP error in tool call", async () => {
      mockFetch.mockResolvedValue(createMockResponse({}, false));

      await expect(
        customServers.callToolFromMCP("httpTest", "search", {})
      ).rejects.toThrow("HTTP 500");
    });

    it("should handle MCP error response in HTTP tool call", async () => {
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "call-httpTest-search-123",
          error: { code: -32000, message: "Search failed" },
        })
      );

      await expect(
        customServers.callToolFromMCP("httpTest", "search", {})
      ).rejects.toThrow("Search failed");
    });

    it("should throw if HTTP server not found for direct call", async () => {
      // Line 522: direct call to callToolFromHttpMCP when server doesn't exist
      customServers.httpServers = {};

      await expect(
        customServers.callToolFromHttpMCP("httpTest", "search", {})
      ).rejects.toThrow("HTTP MCP server httpTest is not running");
    });

    it("should throw if no result in HTTP response", async () => {
      // Line 579: response without result field
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "call-httpTest-search-123",
          // No result or error field
        })
      );

      await expect(
        customServers.callToolFromMCP("httpTest", "search", {})
      ).rejects.toThrow("No result in response");
    });

    it("should parse SSE-formatted response in tool call", async () => {
      // Lines 49-52: SSE parsing in tool call context
      mockFetch.mockResolvedValue(
        createSSEMockResponse({
          jsonrpc: "2.0",
          id: "call-httpTest-search-123",
          result: { data: "sse-result" },
        })
      );

      const result = await customServers.callToolFromMCP("httpTest", "search", {
        query: "test",
      });

      expect(result).toBe(JSON.stringify({ data: "sse-result" }));
    });
  });

  // ==========================================================================
  // callToolFromStdioMCP error handling
  // ==========================================================================

  describe("callToolFromStdioMCP error handling", () => {
    beforeEach(() => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      customServers.tools.test = [
        { name: "read_file", description: "Read", inputSchema: {} },
      ];
    });

    it("should catch and rethrow stdin errors during tool call", async () => {
      // Line 669: catch block when stdin throws during tool call
      const proc = customServers.customServersProcesses.test;
      (proc.stdin as ReturnType<typeof vi.fn>).mockImplementation(() => {
        throw new Error("Connection lost");
      });

      await expect(
        customServers.callToolFromStdioMCP("test", "read_file", {})
      ).rejects.toThrow("Connection lost");
    });

    it("should use empty array when tools are not defined for server", async () => {
      // Branch coverage: tools[serverType] || []
      customServers.tools = {}; // No tools defined

      await expect(
        customServers.callToolFromStdioMCP("test", "read_file", {})
      ).rejects.toThrow("Tool read_file not found");
    });

    it("should ignore non-matching response ids", async () => {
      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;

      const promise = customServers.callToolFromStdioMCP("test", "read_file", {
        path: "/test",
      });

      // The `initialize` sent on start precedes it: the call is the last write.
      const msg = stdinMock.mock.calls[stdinMock.mock.calls.length - 1][0];
      const parsed = JSON.parse(msg.trim());

      // Send a response with different id (should be ignored)
      proc.onprocess(
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: "different-id",
          result: { content: "wrong" },
        })
      );

      // Send correct response
      proc.onprocess(
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          result: { content: "correct" },
        })
      );

      const result = await promise;
      expect(result).toBe(JSON.stringify({ content: "correct" }));
    });

    it("should ignore invalid JSON in responses", async () => {
      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;

      const promise = customServers.callToolFromStdioMCP("test", "read_file", {
        path: "/test",
      });

      // The `initialize` sent on start precedes it: the call is the last write.
      const msg = stdinMock.mock.calls[stdinMock.mock.calls.length - 1][0];
      const parsed = JSON.parse(msg.trim());

      // Send invalid JSON (should be ignored)
      proc.onprocess(0, "not valid json");

      // Send correct response
      proc.onprocess(
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          result: { content: "data" },
        })
      );

      const result = await promise;
      expect(result).toBe(JSON.stringify({ content: "data" }));
    });

    it("should ignore stderr messages during tool call", async () => {
      const proc = customServers.customServersProcesses.test;
      const stdinMock = proc.stdin as unknown as ReturnType<typeof vi.fn>;

      const promise = customServers.callToolFromStdioMCP("test", "read_file", {
        path: "/test",
      });

      // The `initialize` sent on start precedes it: the call is the last write.
      const msg = stdinMock.mock.calls[stdinMock.mock.calls.length - 1][0];
      const parsed = JSON.parse(msg.trim());

      // Send stderr message (type 1), should be ignored
      proc.onprocess(
        1,
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          result: { content: "stderr-data" },
        })
      );

      // Send correct stdout response
      proc.onprocess(
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          result: { content: "stdout-data" },
        })
      );

      const result = await promise;
      expect(result).toBe(JSON.stringify({ content: "stdout-data" }));
    });
  });

  // ==========================================================================
  // callToolFromHttpMCP edge cases
  // ==========================================================================

  describe("callToolFromHttpMCP edge cases", () => {
    beforeEach(() => {
      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
        headers: { Authorization: "Bearer token" },
      };
      customServers.customServersLogs.httpTest = [];
    });

    it("should use empty array when tools are not defined for HTTP server", async () => {
      // Branch coverage: tools[serverType] || []
      customServers.tools = {}; // No tools defined

      await expect(
        customServers.callToolFromHttpMCP("httpTest", "search", {})
      ).rejects.toThrow("Tool search not found");
    });
  });

  // ==========================================================================
  // getTools
  // ==========================================================================

  describe("getTools", () => {
    it("should return tools object", () => {
      customServers.tools = {
        server1: [{ name: "t1", description: "", inputSchema: {} }],
      };

      expect(customServers.getTools()).toEqual(customServers.tools);
    });
  });

  // ==========================================================================
  // initCustomServer stdin error
  // ==========================================================================

  describe("initCustomServer stdin error", () => {
    it("should catch stdin errors", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();

      const proc = customServers.customServersProcesses.test;
      (proc.stdin as ReturnType<typeof vi.fn>).mockImplementation(() => {
        throw new Error("stdin error");
      });

      // Should not throw
      vi.advanceTimersByTime(1000);
    });
  });

  // ==========================================================================
  // Mixed servers (both stdio and HTTP)
  // ==========================================================================

  describe("Mixed servers", () => {
    it("should handle both stdio and HTTP servers", async () => {
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "init-httpServer",
          result: { capabilities: {} },
        })
      );

      customServers.setCustomServers({
        mcpServers: {
          stdioServer: { command: "npx", args: ["mcp-stdio"] },
          httpServer: { url: "https://api.example.com/mcp" },
        },
      });

      customServers.startCustomServers();

      expect(processCount).toBe(1); // Only stdio server creates process
      expect(customServers.httpServers.httpServer).toBeDefined();
      expect(customServers.customServersProcesses.stdioServer).toBeDefined();
    });

    it("should clean up deleted servers of both types", () => {
      // Setup stdio server
      customServers.setCustomServers({
        mcpServers: { stdioServer: { command: "npx" } },
      });
      customServers.startCustomServers();

      // Add HTTP server
      customServers.httpServers.httpServer = {
        url: "https://example.com/mcp",
        abortController: new AbortController(),
      };

      // Now update config to remove both
      customServers.setCustomServers({ mcpServers: {} });
      customServers.startCustomServers();

      expect(customServers.customServersProcesses.stdioServer).toBeUndefined();
      expect(customServers.httpServers.httpServer).toBeUndefined();
    });
  });

  // ==========================================================================
  // MCP session lifecycle (Streamable HTTP)
  // ==========================================================================

  describe("HTTP session lifecycle", () => {
    // Response carrying an `Mcp-Session-Id` header (stateful server).
    const createSessionResponse = (data: unknown, sessionId: string) => ({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name === "Mcp-Session-Id" ? sessionId : null),
      },
      text: () => Promise.resolve(JSON.stringify(data)),
    });

    it("should capture Mcp-Session-Id from the initialize response", async () => {
      mockFetch
        .mockResolvedValueOnce(
          createSessionResponse(
            {
              jsonrpc: "2.0",
              id: "init-httpTest",
              result: { capabilities: {} },
            },
            "sess-abc"
          )
        )
        .mockResolvedValueOnce(
          createSessionResponse(
            { jsonrpc: "2.0", id: "tools-httpTest-1", result: { tools: [] } },
            "sess-abc"
          )
        );

      customServers.httpServers.httpTest = { url: "https://example.com/mcp" };
      customServers.customServersLogs.httpTest = [];

      await customServers.initHttpServer("httpTest");

      expect(customServers.httpServers.httpTest.sessionId).toBe("sess-abc");
    });

    it("should echo the session id on subsequent requests", async () => {
      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
        sessionId: "sess-xyz",
      };
      customServers.tools.httpTest = [
        { name: "search", description: "", inputSchema: {} },
      ];
      customServers.customServersLogs.httpTest = [];

      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "call-httpTest-search-1",
          result: { ok: true },
        })
      );

      await customServers.callToolFromMCP("httpTest", "search", {});

      expect(mockFetch.mock.calls[0][1].headers).toMatchObject({
        "Mcp-Session-Id": "sess-xyz",
      });
    });

    it("should send a DELETE to terminate the session on delete", () => {
      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
        sessionId: "sess-123",
        headers: { Authorization: "Bearer token" },
      };

      customServers.deleteCustomServer("httpTest");

      expect(mockFetch).toHaveBeenCalledWith(
        "https://example.com/mcp",
        expect.objectContaining({
          method: "DELETE",
          headers: expect.objectContaining({
            "Mcp-Session-Id": "sess-123",
            Authorization: "Bearer token",
          }),
        })
      );
    });

    it("should not send DELETE for a stateless server (no session id)", () => {
      customServers.httpServers.httpTest = {
        url: "https://example.com/mcp",
      };

      customServers.deleteCustomServer("httpTest");

      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  // ==========================================================================
  // dispose
  // ==========================================================================

  describe("dispose", () => {
    it("should end stdio processes and close HTTP sessions", () => {
      customServers.setCustomServers({
        mcpServers: { stdioServer: { command: "npx" } },
      });
      customServers.startCustomServers();
      const proc = customServers.customServersProcesses.stdioServer;

      customServers.httpServers.httpServer = {
        url: "https://example.com/mcp",
        sessionId: "sess-9",
      };

      customServers.dispose();

      expect(proc.end).toHaveBeenCalled();
      expect(customServers.customServersProcesses.stdioServer).toBeUndefined();
      expect(customServers.httpServers.httpServer).toBeUndefined();
      expect(mockFetch).toHaveBeenCalledWith(
        "https://example.com/mcp",
        expect.objectContaining({ method: "DELETE" })
      );
    });

    it("should reject in-flight stdio tool calls", async () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      customServers.tools.test = [
        { name: "read_file", description: "", inputSchema: {} },
      ];

      const promise = customServers.callToolFromStdioMCP(
        "test",
        "read_file",
        {}
      );

      customServers.dispose();

      await expect(promise).rejects.toThrow("MCP client disposed");
    });
  });

  // ==========================================================================
  // stdio framing + notifications (tools/list_changed)
  // ==========================================================================

  describe("stdio framing", () => {
    const startStdio = () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      return customServers.customServersProcesses.test;
    };

    it("should reassemble a response split across two chunks", () => {
      startStdio();
      const msg = JSON.stringify({
        jsonrpc: "2.0",
        id: "tools-test-1",
        result: { tools: [{ name: "tool1" }] },
      });
      const cut = Math.floor(msg.length / 2);

      customServers.onProcess("test", 0, msg.slice(0, cut));
      expect(customServers.tools.test).toBeUndefined();

      customServers.onProcess("test", 0, `${msg.slice(cut)}\n`);
      expect(customServers.tools.test).toEqual([{ name: "tool1" }]);
    });

    it("should handle a response and a notification in one chunk", () => {
      startStdio();
      const response = JSON.stringify({
        jsonrpc: "2.0",
        id: "tools-test-1",
        result: { tools: [{ name: "tool1" }] },
      });
      const notification = JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/tools/list_changed",
      });

      customServers.onProcess("test", 0, `${response}\n${notification}\n`);

      expect(customServers.tools.test).toEqual([{ name: "tool1" }]);
      vi.advanceTimersByTime(300);
      const calls = (lastProcess.stdin as ReturnType<typeof vi.fn>).mock.calls;
      expect(calls.some((c: string[]) => c[0].includes("tools/list"))).toBe(
        true
      );
    });

    it("should drop a non-JSON stdout line without poisoning later ones", () => {
      startStdio();
      customServers.onProcess("test", 0, "server started on stdio");

      const msg = JSON.stringify({
        jsonrpc: "2.0",
        id: "tools-test-1",
        result: { tools: [{ name: "tool1" }] },
      });
      customServers.onProcess("test", 0, `${msg}\n`);

      expect(customServers.tools.test).toEqual([{ name: "tool1" }]);
    });

    it("should send notifications/initialized after the initialize response", () => {
      const proc = startStdio();
      const stdinMock = proc.stdin as ReturnType<typeof vi.fn>;
      stdinMock.mockClear();

      customServers.onProcess(
        "test",
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: "init-test",
          result: { capabilities: { tools: { listChanged: true } } },
        })
      );

      // `initialized`, then the listing the answer triggers.
      expect(stdinMock).toHaveBeenCalledTimes(2);
      const sent = JSON.parse(stdinMock.mock.calls[0][0] as string);
      expect(sent).toEqual({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      });
      expect(stdinMock.mock.calls[0][0]).toMatch(/\n$/);
      expect(JSON.parse(stdinMock.mock.calls[1][0] as string).method).toBe(
        "tools/list"
      );
      expect(customServers.serverCapabilities.test).toEqual({
        tools: { listChanged: true },
      });
    });

    it("drops a stdio server that answers with an unsupported revision", () => {
      const proc = startStdio();
      const stdinMock = proc.stdin as ReturnType<typeof vi.fn>;
      stdinMock.mockClear();

      customServers.onProcess(
        "test",
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: "init-test",
          result: { protocolVersion: "2099-01-01" },
        })
      );

      expect(customServers.initedCustomServers.test).toBeFalsy();
      const methods = stdinMock.mock.calls.map(
        (c: string[]) => JSON.parse(c[0]).method
      );
      expect(methods).not.toContain("notifications/initialized");
    });

    it("should send initialized before the first tools/list", () => {
      const proc = startStdio();
      const stdinMock = proc.stdin as ReturnType<typeof vi.fn>;
      stdinMock.mockClear();

      customServers.onProcess(
        "test",
        0,
        JSON.stringify({ jsonrpc: "2.0", id: "init-test", result: {} })
      );
      vi.advanceTimersByTime(1000);

      const methods = stdinMock.mock.calls.map(
        (c: string[]) => JSON.parse(c[0]).method
      );
      expect(methods.indexOf("notifications/initialized")).toBeGreaterThan(-1);
      expect(methods.indexOf("notifications/initialized")).toBeLessThan(
        methods.indexOf("tools/list")
      );
    });

    it("does not take a refused initialize over HTTP as a handshake", async () => {
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "init-test",
          error: { code: -32602, message: "Unsupported protocol version" },
        })
      );
      customServers.setCustomServers({
        mcpServers: { test: { url: "http://localhost:3000" } },
      });
      customServers.startCustomServers();
      await vi.runAllTimersAsync();

      const methods = mockFetch.mock.calls.map((c) =>
        typeof c[1]?.body === "string" ? JSON.parse(c[1].body).method : null
      );
      expect(methods).not.toContain("notifications/initialized");
      expect(customServers.initedCustomServers.test).toBeFalsy();
    });

    it("drops an HTTP server that answers with an unsupported revision", async () => {
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "init-test",
          result: { protocolVersion: "2099-01-01" },
        })
      );
      customServers.setCustomServers({
        mcpServers: { test: { url: "http://localhost:3000" } },
      });
      customServers.startCustomServers();
      await vi.runAllTimersAsync();

      expect(customServers.initedCustomServers.test).toBeFalsy();
    });

    it("replaces a configured accept header in any case with the Streamable HTTP one", async () => {
      mockFetch.mockResolvedValue(
        createMockResponse({ jsonrpc: "2.0", id: "init-test", result: {} })
      );
      customServers.setCustomServers({
        mcpServers: {
          test: {
            url: "http://localhost:3000",
            headers: { accept: "application/json" },
          },
        },
      });
      customServers.startCustomServers();
      await vi.runAllTimersAsync();

      const headers = mockFetch.mock.calls[0][1].headers as Record<
        string,
        string
      >;
      expect(headers.accept).toBeUndefined();
      expect(headers.Accept).toBe("application/json, text/event-stream");
    });

    it("should send initialized over HTTP between initialize and tools/list", async () => {
      mockFetch.mockResolvedValue(
        createMockResponse({
          jsonrpc: "2.0",
          id: "init-test",
          result: { protocolVersion: "2025-03-26" },
        })
      );
      customServers.setCustomServers({
        mcpServers: { test: { url: "http://localhost:3000" } },
      });
      customServers.startCustomServers();
      await vi.runAllTimersAsync();

      const sent = mockFetch.mock.calls.map((c) => ({
        method:
          typeof c[1]?.body === "string" ? JSON.parse(c[1].body).method : null,
        version: (c[1]?.headers as Record<string, string> | undefined)?.[
          "MCP-Protocol-Version"
        ],
      }));
      expect(sent.slice(0, 3)).toEqual([
        { method: "initialize", version: undefined },
        { method: "notifications/initialized", version: "2025-03-26" },
        { method: "tools/list", version: "2025-03-26" },
      ]);
      const init = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(init.params.protocolVersion).toBe("2025-06-18");
      expect(init.params.capabilities).toEqual({});
    });

    it("should answer a server ping and reject unknown server requests", () => {
      const proc = startStdio();
      const stdinMock = proc.stdin as ReturnType<typeof vi.fn>;
      stdinMock.mockClear();

      customServers.onProcess(
        "test",
        0,
        `${JSON.stringify({ jsonrpc: "2.0", id: 7, method: "ping" })}\n` +
          `${JSON.stringify({ jsonrpc: "2.0", id: 8, method: "roots/list" })}\n`
      );

      const replies = stdinMock.mock.calls.map((c: string[]) =>
        JSON.parse(c[0])
      );
      expect(replies).toEqual([
        { jsonrpc: "2.0", id: 7, result: {} },
        {
          jsonrpc: "2.0",
          id: 8,
          error: { code: -32601, message: "Method not found: roots/list" },
        },
      ]);
    });
  });

  describe("sampling/createMessage", () => {
    const samplingRequest = (id: string | number, params?: unknown) =>
      `${JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "sampling/createMessage",
        ...(params === undefined ? {} : { params }),
      })}\n`;

    const translation = {
      systemPrompt: "Translate into Russian",
      messages: [
        { role: "user", content: { type: "text", text: '{"1":"Hello"}' } },
      ],
      maxTokens: 4096,
      includeContext: "none",
      metadata: { actionType: "Translation" },
    };

    const startStdio = () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "node", args: ["server.js"] } },
      });
      customServers.startCustomServers();
      const proc = customServers.customServersProcesses["test"];
      const stdinMock = proc.stdin as ReturnType<typeof vi.fn>;
      return { proc, stdinMock };
    };

    // Responses only: the unanswered `initialize` keeps being re-sent on
    // the same stdin while the timers run.
    const repliesOf = (stdinMock: ReturnType<typeof vi.fn>) =>
      stdinMock.mock.calls
        .map((c: string[]) => JSON.parse(c[0]))
        .filter((m: { method?: string }) => m.method === undefined);

    it("should not advertise sampling without a sampler and refuse the request", () => {
      const { stdinMock } = startStdio();
      const init = JSON.parse(stdinMock.mock.calls[0][0]);
      expect(init.method).toBe("initialize");
      expect(init.params.capabilities).toEqual({});

      stdinMock.mockClear();
      customServers.onProcess("test", 0, samplingRequest(8, translation));
      expect(repliesOf(stdinMock)).toEqual([
        {
          jsonrpc: "2.0",
          id: 8,
          error: {
            code: -32601,
            message: "Method not found: sampling/createMessage",
          },
        },
      ]);
    });

    it("should advertise sampling on stdio initialize once a sampler is set", () => {
      customServers.setSampler(vi.fn());
      const { stdinMock } = startStdio();
      const init = JSON.parse(stdinMock.mock.calls[0][0]);
      expect(init.params.capabilities).toEqual({ sampling: {} });
    });

    it("should run the request through the sampler and answer under its id", async () => {
      const sampler = vi
        .fn()
        .mockResolvedValue({ text: '{"1":"Привет"}', model: "some-model" });
      customServers.setSampler(sampler);
      const { stdinMock } = startStdio();
      stdinMock.mockClear();

      customServers.onProcess(
        "test",
        0,
        samplingRequest("dbt-s-1", translation)
      );
      await vi.runAllTimersAsync();

      expect(sampler).toHaveBeenCalledWith({
        systemPrompt: "Translate into Russian",
        text: '{"1":"Hello"}',
        maxTokens: 4096,
        actionType: "Translation",
      });
      expect(repliesOf(stdinMock)).toEqual([
        {
          jsonrpc: "2.0",
          id: "dbt-s-1",
          result: {
            role: "assistant",
            content: { type: "text", text: '{"1":"Привет"}' },
            model: "some-model",
            stopReason: "endTurn",
          },
        },
      ]);
    });

    it("should answer a failed sampler with an internal error", async () => {
      customServers.setSampler(
        vi.fn().mockRejectedValue(new Error("No profile assigned"))
      );
      const { stdinMock } = startStdio();
      stdinMock.mockClear();

      customServers.onProcess("test", 0, samplingRequest(3, translation));
      await vi.runAllTimersAsync();

      expect(repliesOf(stdinMock)).toEqual([
        {
          jsonrpc: "2.0",
          id: 3,
          error: { code: -32603, message: "No profile assigned" },
        },
      ]);
    });

    it("should answer a sampler that throws synchronously", async () => {
      customServers.setSampler(() => {
        throw new Error("boom");
      });
      const { stdinMock } = startStdio();
      stdinMock.mockClear();

      customServers.onProcess("test", 0, samplingRequest(4, translation));
      await vi.runAllTimersAsync();

      expect(repliesOf(stdinMock)).toEqual([
        { jsonrpc: "2.0", id: 4, error: { code: -32603, message: "boom" } },
      ]);
    });

    it("should refuse a request without message text as invalid params", async () => {
      const sampler = vi.fn();
      customServers.setSampler(sampler);
      const { stdinMock } = startStdio();
      stdinMock.mockClear();

      customServers.onProcess("test", 0, samplingRequest(5));
      customServers.onProcess(
        "test",
        0,
        samplingRequest(6, {
          messages: [{ role: "user", content: { type: "image", data: "…" } }],
        })
      );
      await vi.runAllTimersAsync();

      expect(sampler).not.toHaveBeenCalled();
      expect(
        repliesOf(stdinMock).map(
          (r: { id: number; error: { code: number } }) => [r.id, r.error.code]
        )
      ).toEqual([
        [5, -32602],
        [6, -32602],
      ]);
    });

    it("should keep a tool call waiting while its sampling request runs", async () => {
      let finish: (value: { text: string }) => void = () => undefined;
      customServers.setSampler(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      startStdio();
      customServers.tools["test"] = [
        { name: "translate" },
      ] as unknown as (typeof customServers.tools)[string];

      let outcome = "pending";
      customServers.callToolFromStdioMCP("test", "translate", {}).then(
        () => (outcome = "resolved"),
        (error: Error) => (outcome = error.message)
      );
      customServers.onProcess("test", 0, samplingRequest(1, translation));

      // Well past the 30 s idle timeout: the model is still answering.
      await vi.advanceTimersByTimeAsync(120_000);
      expect(outcome).toBe("pending");

      // Answered: the idle timeout runs again from here.
      finish({ text: "done" });
      await vi.advanceTimersByTimeAsync(29_000);
      expect(outcome).toBe("pending");
      await vi.advanceTimersByTimeAsync(2_000);
      expect(outcome).toBe("Timeout waiting for tool response from test");
    });

    it("should still give a tool call up at the hard cap during sampling", async () => {
      customServers.setSampler(() => new Promise(() => undefined));
      startStdio();
      customServers.tools["test"] = [
        { name: "translate" },
      ] as unknown as (typeof customServers.tools)[string];

      let outcome = "pending";
      customServers.callToolFromStdioMCP("test", "translate", {}).then(
        () => (outcome = "resolved"),
        (error: Error) => (outcome = error.message)
      );
      customServers.onProcess("test", 0, samplingRequest(1, translation));

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 1000);
      expect(outcome).toBe("Timeout waiting for tool response from test");
    });

    it("should not run the sampler for a request inside an HTTP response", async () => {
      const sampler = vi.fn().mockResolvedValue({ text: "x" });
      customServers.setSampler(sampler);
      const body = [
        {
          jsonrpc: "2.0",
          id: "s-1",
          method: "sampling/createMessage",
          params: translation,
        },
        {
          jsonrpc: "2.0",
          id: "init-remote",
          result: { protocolVersion: "2025-06-18", capabilities: {} },
        },
      ]
        .map((m) => `event: message\ndata: ${JSON.stringify(m)}\n\n`)
        .join("");
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: () => Promise.resolve(body),
      });

      customServers.setCustomServers({
        mcpServers: { remote: { url: "https://example.com/mcp" } },
      });
      customServers.startCustomServers();
      await vi.advanceTimersByTimeAsync(10);

      expect(mockFetch).toHaveBeenCalled();
      expect(sampler).not.toHaveBeenCalled();
    });

    it("should not run the sampler for an HTTP response while a stdio process is left under the name", async () => {
      const sampler = vi.fn().mockResolvedValue({ text: "x" });
      customServers.setSampler(sampler);
      // The server ran as stdio, then its entry was changed to a `url`.
      const { stdinMock } = startStdio();
      stdinMock.mockClear();
      const body = [
        {
          jsonrpc: "2.0",
          id: "s-1",
          method: "sampling/createMessage",
          params: translation,
        },
        {
          jsonrpc: "2.0",
          id: "init-test",
          result: { protocolVersion: "2025-06-18", capabilities: {} },
        },
      ]
        .map((m) => `event: message\ndata: ${JSON.stringify(m)}\n\n`)
        .join("");
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: () => Promise.resolve(body),
      });

      customServers.setCustomServers({
        mcpServers: { test: { url: "https://example.com/mcp" } },
      });
      customServers.startCustomServers();
      await vi.advanceTimersByTimeAsync(10);

      expect(mockFetch).toHaveBeenCalled();
      expect(sampler).not.toHaveBeenCalled();
      expect(repliesOf(stdinMock)).toEqual([]);
    });

    it("should drop an answer that arrives after the server was restarted", async () => {
      let finish: (value: { text: string }) => void = () => undefined;
      customServers.setSampler(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      startStdio();
      customServers.onProcess("test", 0, samplingRequest(9, translation));
      await vi.advanceTimersByTimeAsync(0);

      customServers.restartCustomServer("test");
      const restarted = customServers.customServersProcesses["test"];
      const stdinMock = restarted.stdin as ReturnType<typeof vi.fn>;
      finish({ text: "late" });
      await vi.advanceTimersByTimeAsync(0);

      const ids = repliesOf(stdinMock).map((r: { id?: unknown }) => r.id);
      expect(ids).not.toContain(9);
    });
  });

  describe("notifications/tools/list_changed", () => {
    const toolsResponse = (id: string, names: string[]) =>
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: { tools: names.map((name) => ({ name })) },
      });
    const listChanged = JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/tools/list_changed",
    });

    const startListed = () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      customServers.onProcess(
        "test",
        0,
        `${toolsResponse("tools-test-0", ["a"])}\n`
      );
      const proc = customServers.customServersProcesses.test;
      (proc.stdin as ReturnType<typeof vi.fn>).mockClear();
      return proc.stdin as ReturnType<typeof vi.fn>;
    };

    const toolsListCalls = (stdinMock: ReturnType<typeof vi.fn>) =>
      stdinMock.mock.calls.filter(
        (c: string[]) => JSON.parse(c[0]).method === "tools/list"
      );

    it("should re-request tools/list after the debounce", () => {
      const stdinMock = startListed();

      customServers.onProcess("test", 0, `${listChanged}\n`);
      expect(toolsListCalls(stdinMock)).toHaveLength(0);

      vi.advanceTimersByTime(250);
      expect(toolsListCalls(stdinMock)).toHaveLength(1);
    });

    it("should replace the tool list and emit tools-changed on the answer", () => {
      const stdinMock = startListed();
      mockEventBus.emit.mockClear();

      customServers.onProcess("test", 0, `${listChanged}\n`);
      vi.advanceTimersByTime(250);
      const sent = JSON.parse(toolsListCalls(stdinMock)[0][0] as string);

      customServers.onProcess(
        "test",
        0,
        `${toolsResponse(sent.id, ["b", "c"])}\n`
      );

      expect(customServers.tools.test).toEqual([{ name: "b" }, { name: "c" }]);
      expect(mockEventBus.emit).toHaveBeenCalledWith("tools-changed");
    });

    it("should coalesce a burst of notifications into one listing", () => {
      const stdinMock = startListed();

      customServers.onProcess("test", 0, `${listChanged}\n${listChanged}\n`);
      vi.advanceTimersByTime(100);
      customServers.onProcess("test", 0, `${listChanged}\n`);
      vi.advanceTimersByTime(250);

      expect(toolsListCalls(stdinMock)).toHaveLength(1);
    });

    it("should queue one more listing when a notification lands mid-flight", () => {
      const stdinMock = startListed();

      customServers.onProcess("test", 0, `${listChanged}\n`);
      vi.advanceTimersByTime(250);
      expect(toolsListCalls(stdinMock)).toHaveLength(1);
      const first = JSON.parse(toolsListCalls(stdinMock)[0][0] as string);

      // Two more while the first listing is unanswered: no new request yet.
      customServers.onProcess("test", 0, `${listChanged}\n${listChanged}\n`);
      vi.advanceTimersByTime(1000);
      expect(toolsListCalls(stdinMock)).toHaveLength(1);

      // The answer releases exactly one follow-up listing.
      customServers.onProcess("test", 0, `${toolsResponse(first.id, ["b"])}\n`);
      expect(toolsListCalls(stdinMock)).toHaveLength(2);
      const second = JSON.parse(toolsListCalls(stdinMock)[1][0] as string);
      expect(second.id).not.toBe(first.id);
    });

    describe("during a tools/call", () => {
      const startCall = () => {
        const stdinMock = startListed();
        customServers.tools.test = [
          { name: "open_document", description: "", inputSchema: {} },
        ];
        const promise = customServers.callToolFromMCP(
          "test",
          "open_document",
          {}
        );
        const call = JSON.parse(stdinMock.mock.calls[0][0] as string);
        return { stdinMock, promise, callId: call.id as string };
      };
      const callReply = (id: string) =>
        JSON.stringify({ jsonrpc: "2.0", id, result: { content: "ok" } });

      it("should list right away instead of debouncing", () => {
        const { stdinMock } = startCall();

        customServers.onProcess("test", 0, `${listChanged}\n`);

        expect(toolsListCalls(stdinMock)).toHaveLength(1);
      });

      it("should hold the result until the new list is in", async () => {
        const { stdinMock, promise, callId } = startCall();
        let settled = false;
        void promise.then(() => {
          settled = true;
        });

        // Server order: list_changed, then the call's reply.
        customServers.onProcess(
          "test",
          0,
          `${listChanged}\n${callReply(callId)}\n`
        );
        await vi.advanceTimersByTimeAsync(0);
        expect(settled).toBe(false);

        const list = JSON.parse(toolsListCalls(stdinMock)[0][0] as string);
        customServers.onProcess(
          "test",
          0,
          `${toolsResponse(list.id, ["open_document", "word_write"])}\n`
        );

        await expect(promise).resolves.toBe(JSON.stringify({ content: "ok" }));
        expect(customServers.tools.test).toEqual([
          { name: "open_document" },
          { name: "word_write" },
        ]);
      });

      it("should not hold the result when the catalog did not change", async () => {
        const { stdinMock, promise, callId } = startCall();

        customServers.onProcess("test", 0, `${callReply(callId)}\n`);

        await expect(promise).resolves.toBe(JSON.stringify({ content: "ok" }));
        expect(toolsListCalls(stdinMock)).toHaveLength(0);
      });

      it("should release the result when the listing is never answered", async () => {
        const { promise, callId } = startCall();

        customServers.onProcess(
          "test",
          0,
          `${listChanged}\n${callReply(callId)}\n`
        );
        await vi.advanceTimersByTimeAsync(1500);

        await expect(promise).resolves.toBe(JSON.stringify({ content: "ok" }));
      });

      it("should release the result when the process exits", async () => {
        const { promise, callId } = startCall();

        customServers.onProcess(
          "test",
          0,
          `${listChanged}\n${callReply(callId)}\n`
        );
        customServers.onProcess("test", 2, "exit");

        await expect(promise).resolves.toBe(JSON.stringify({ content: "ok" }));
      });
    });

    it("should ignore list_changed for a server that is not running", () => {
      customServers.customServersLogs.test = [];
      customServers.onProcess("test", 0, `${listChanged}\n`);
      vi.advanceTimersByTime(1000);
      // No process, nothing to write to — must not throw.
      expect(customServers.customServersProcesses.test).toBeUndefined();
    });

    it("should not stall waitUntilReady when a refresh empties the list", async () => {
      const stdinMock = startListed();
      customServers.onProcess("test", 0, `${listChanged}\n`);
      vi.advanceTimersByTime(250);
      const sent = JSON.parse(toolsListCalls(stdinMock)[0][0] as string);
      customServers.onProcess("test", 0, `${toolsResponse(sent.id, [])}\n`);

      expect(customServers.tools.test).toEqual([]);
      expect(customServers.listedCustomServers.test).toBe(true);
      await expect(customServers.waitUntilReady(3000)).resolves.toBeUndefined();
    });

    it("should cancel a pending refresh on restart and forget the listed mark", () => {
      startListed();
      customServers.onProcess("test", 0, `${listChanged}\n`);

      customServers.restartCustomServer("test");
      const stdinMock = lastProcess.stdin as ReturnType<typeof vi.fn>;
      vi.advanceTimersByTime(250);

      expect(toolsListCalls(stdinMock)).toHaveLength(0);
      expect(customServers.listedCustomServers.test).toBeUndefined();
      expect(customServers.initedCustomServers.test).toBe(false);
    });

    it("should forget the listed mark when the process exits", () => {
      startListed();
      expect(customServers.listedCustomServers.test).toBe(true);

      customServers.onProcess("test", 2, "exit 1");

      expect(customServers.listedCustomServers.test).toBeUndefined();
    });
  });

  // ==========================================================================
  // handshake lifecycle — every new process starts with initialize
  // ==========================================================================

  describe("handshake lifecycle", () => {
    const methodsSent = (stdinMock: ReturnType<typeof vi.fn>) =>
      stdinMock.mock.calls.map((c: string[]) => JSON.parse(c[0]).method);

    it("should run initialize again after a restart even if the server was stopped", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      customServers.onProcess(
        "test",
        0,
        JSON.stringify({ jsonrpc: "2.0", id: "init-test", result: {} })
      );
      // The old process died: stop mark set, inited left true.
      customServers.onProcess("test", 2, "exit 1");
      expect(customServers.stoppedCustomServers).toContain("test");

      customServers.restartCustomServer("test");
      const stdinMock = lastProcess.stdin as ReturnType<typeof vi.fn>;

      expect(customServers.stoppedCustomServers).not.toContain("test");
      expect(methodsSent(stdinMock)).toEqual(["initialize"]);
    });

    it("should run initialize on a re-add after delete instead of reusing the inited flag", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      customServers.onProcess(
        "test",
        0,
        JSON.stringify({ jsonrpc: "2.0", id: "init-test", result: {} })
      );
      customServers.deleteCustomServer("test");
      expect(customServers.initedCustomServers.test).toBeUndefined();

      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      const stdinMock = lastProcess.stdin as ReturnType<typeof vi.fn>;

      expect(methodsSent(stdinMock)).toEqual(["initialize"]);
    });

    it("should re-run initialize once when tools/list is rejected", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      const stdinMock = lastProcess.stdin as ReturnType<typeof vi.fn>;
      customServers.onProcess(
        "test",
        0,
        JSON.stringify({ jsonrpc: "2.0", id: "init-test", result: {} })
      );
      expect(methodsSent(stdinMock)).toEqual([
        "initialize",
        "notifications/initialized",
        "tools/list",
      ]);
      const listId = JSON.parse(stdinMock.mock.calls[2][0] as string).id;

      customServers.onProcess(
        "test",
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: listId,
          error: {
            code: 0,
            message:
              'method "tools/list" is invalid during session initialization',
          },
        })
      );
      expect(customServers.initedCustomServers.test).toBe(false);
      expect(methodsSent(stdinMock).slice(3)).toEqual(["initialize"]);

      // Second rejection does not loop.
      customServers.onProcess(
        "test",
        0,
        JSON.stringify({ jsonrpc: "2.0", id: "init-test", result: {} })
      );
      expect(methodsSent(stdinMock).slice(-1)).toEqual(["tools/list"]);
      const secondListId = JSON.parse(
        stdinMock.mock.calls[stdinMock.mock.calls.length - 1][0] as string
      ).id;
      customServers.onProcess(
        "test",
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: secondListId,
          error: { code: 0, message: "still no" },
        })
      );
      const before = stdinMock.mock.calls.length;
      vi.advanceTimersByTime(3000);
      expect(stdinMock.mock.calls.length).toBe(before);
    });
  });

  describe("host spawn refusal", () => {
    it("should mark the server stopped when the host returns no process id", () => {
      const platform = {
        process: {
          createProcess: () => {
            const p = new MockExternalProcess();
            // Desktop `ExternalProcess`: id is -1 until start(), then whatever
            // `_createProcess` returned — `undefined` in a frame that may not
            // spawn.
            (p as unknown as { id: unknown }).id = -1;
            p.start = vi.fn(() => {
              (p as unknown as { id: unknown }).id = undefined;
            });
            return p;
          },
          isAvailable: () => true,
        },
        file: null,
        env: { platform: "desktop" },
        hostTools: null,
      } as unknown as PlatformAdapter;
      const cs = new CustomServers(
        platform,
        mockEventBus as unknown as ChatEventBus
      );
      cs.setCustomServers({ mcpServers: { test: { command: "npx" } } });
      cs.startCustomServers();
      vi.advanceTimersByTime(3000);

      expect(cs.stoppedCustomServers).toContain("test");
      expect(cs.customServersLogs.test.join("")).toContain(
        "host could not start the process"
      );
      const stdinMock = lastProcess.stdin as ReturnType<typeof vi.fn>;
      expect(stdinMock).not.toHaveBeenCalled();
    });

    it("should keep the handshake when the host id is a real number", () => {
      const platform = {
        process: {
          createProcess: () => {
            const p = new MockExternalProcess();
            (p as unknown as { id: unknown }).id = -1;
            p.start = vi.fn(() => {
              (p as unknown as { id: unknown }).id = 7;
            });
            return p;
          },
          isAvailable: () => true,
        },
        file: null,
        env: { platform: "desktop" },
        hostTools: null,
      } as unknown as PlatformAdapter;
      const cs = new CustomServers(
        platform,
        mockEventBus as unknown as ChatEventBus
      );
      cs.setCustomServers({ mcpServers: { test: { command: "npx" } } });
      cs.startCustomServers();
      vi.advanceTimersByTime(1000);

      expect(cs.stoppedCustomServers).not.toContain("test");
      expect(lastProcess.stdin).toHaveBeenCalled();
    });

    it("should not treat an initialize error as a completed handshake", () => {
      customServers.setCustomServers({
        mcpServers: { test: { command: "npx" } },
      });
      customServers.startCustomServers();
      const stdinMock = lastProcess.stdin as ReturnType<typeof vi.fn>;
      stdinMock.mockClear();

      customServers.onProcess(
        "test",
        0,
        JSON.stringify({
          jsonrpc: "2.0",
          id: "init-test",
          error: { code: 0, message: 'duplicate "initialize" received' },
        })
      );

      expect(customServers.initedCustomServers.test).not.toBe(true);
      expect(stdinMock).not.toHaveBeenCalled();
    });
  });

  // ==========================================================================
  // Console logging
  // ==========================================================================

  describe("console logging", () => {
    // Everywhere an MCP config carries a credential.
    const SECRETS = [
      "header-secret",
      "env-secret",
      "arg-secret",
      "query-secret",
      "userinfo-secret",
      "path-secret",
      "command-secret",
    ];
    // Zapier-style: the secret is a path segment.
    const SECRET_URL =
      "https://me:userinfo-secret@mcp.example.com/api/mcp/s/path-secret/mcp?api_key=query-secret";
    const SECRET_SERVERS = {
      mcpServers: {
        remote: {
          url: SECRET_URL,
          headers: { Authorization: "Bearer header-secret" },
        },
        local: {
          command: "npx",
          args: ["mcp-x", "--api-key", "arg-secret"],
          env: { MCP_TOKEN: "env-secret" },
        },
        // The whole command line pasted into `command`.
        inline: { command: "/usr/local/bin/mcp-y --token command-secret" },
      },
    };
    // What a browser's fetch rejects a URL with userinfo with.
    const credentialsError = () =>
      new TypeError(
        `Failed to execute 'fetch' on 'Window': Request cannot be constructed from a URL that includes credentials: ${SECRET_URL}`
      );

    let printed: unknown[][];

    beforeEach(() => {
      printed = [];
      for (const level of ["log", "info", "debug", "warn", "error"] as const) {
        vi.spyOn(logger, level).mockImplementation((...args: unknown[]) => {
          printed.push(args);
        });
      }
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    // `JSON.stringify` writes an Error as `{}`; the console prints its
    // message, stack and cause, so the check must see them too.
    const serialize = (value: unknown) =>
      JSON.stringify(value, (_key, v: unknown) =>
        v instanceof Error
          ? { name: v.name, message: v.message, stack: v.stack, cause: v.cause }
          : v
      );

    const expectNoSecrets = (output = serialize(printed)) => {
      for (const secret of SECRETS) expect(output).not.toContain(secret);
    };

    it("never prints a credential from a server's config", async () => {
      mockFetch.mockRejectedValue(credentialsError());

      customServers.setCustomServers(SECRET_SERVERS);
      customServers.startCustomServers();
      // A stateful session makes teardown log the URL when its DELETE fails.
      customServers.httpServers.remote.sessionId = "session";
      customServers.deleteCustomServer("remote");
      await vi.runAllTimersAsync();

      expectNoSecrets();
      // Still enough to tell which server a line is about.
      const output = serialize(printed);
      expect(output).toContain("https://mcp.example.com/…");
      expect(output).toContain("MCP_TOKEN");
      expect(output).toContain('"command":"mcp-y"');
      // The fetch failure itself is reported, cut down.
      expect(output).toContain(
        "includes credentials: https://mcp.example.com/…"
      );
    });

    it("keeps a credential out of a failed tool call's error", async () => {
      customServers.httpServers.remote = { url: SECRET_URL };
      customServers.tools.remote = [
        { name: "search", description: "", inputSchema: {} },
      ];
      mockFetch.mockRejectedValue(credentialsError());

      const failure = await customServers
        .callToolFromHttpMCP("remote", "search", {})
        .catch((e: unknown) => e);

      // The message reaches the tool result the model reads.
      expect(failure).toBeInstanceOf(Error);
      expectNoSecrets(serialize(failure));
      expect((failure as Error).message).toContain("https://mcp.example.com/…");
    });

    it("passes an error the server answered a tool call with as it came", async () => {
      customServers.httpServers.remote = { url: "https://mcp.example.com/mcp" };
      customServers.tools.remote = [
        { name: "search", description: "", inputSchema: {} },
      ];
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        text: () =>
          Promise.resolve(
            JSON.stringify({
              jsonrpc: "2.0",
              id: "x",
              error: {
                code: -32000,
                message: "https://docs.example.com/a/b gone",
              },
            })
          ),
      });

      const failure = (await customServers
        .callToolFromHttpMCP("remote", "search", {})
        .catch((e: unknown) => e)) as Error;

      expect(failure.message).toContain("https://docs.example.com/a/b gone");
    });

    it("never prints a credential when the host cannot create the process", () => {
      const servers = new CustomServers(
        {
          ...mockPlatform,
          process: { createProcess: () => null, isAvailable: () => true },
        } as unknown as PlatformAdapter,
        mockEventBus as unknown as ChatEventBus
      );

      servers.setCustomServers(SECRET_SERVERS);
      servers.startCustomServers();

      expectNoSecrets();
    });
  });
});
