// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

type Room = { id: string; name: string };
type Selected = { cloud: string; room: Room };

let mockConfig: {
  contextEntityId?: string;
  contextRoomScopesRounds?: boolean;
} = {};
let mockContextFolders: Selected[] = [];
let mockFolderContext: Selected | null = null;

vi.mock("../../../widget-config", () => ({
  useWidgetConfig: () => mockConfig,
}));

vi.mock("../../store/context", () => ({
  useStores: () => ({
    useCloudsStore: (selector: (s: Record<string, unknown>) => unknown) =>
      selector({
        selectedContextFolders: mockContextFolders,
        selectedFolderContext: mockFolderContext,
      }),
  }),
}));

import useRoundContextEntityId from "../useRoundContextEntityId";

const room = (id: string): Selected => ({
  cloud: "docspace",
  room: { id, name: `Room ${id}` },
});

describe("useRoundContextEntityId", () => {
  beforeEach(() => {
    mockConfig = {};
    mockContextFolders = [];
    mockFolderContext = null;
  });

  it("falls back to the widget's entity while no room is connected", () => {
    mockConfig = { contextEntityId: "folder-1", contextRoomScopesRounds: true };
    expect(renderHook(useRoundContextEntityId).result.current).toBe("folder-1");
    mockConfig = { contextRoomScopesRounds: true };
    expect(renderHook(useRoundContextEntityId).result.current).toBeUndefined();
  });

  it("keeps the host's scope where rooms do not scope rounds", () => {
    mockConfig = { contextEntityId: "folder-1" };
    mockContextFolders = [room("r1")];
    mockFolderContext = room("f9");
    expect(renderHook(useRoundContextEntityId).result.current).toBe("folder-1");
  });

  it("scopes the round to the first connected room", () => {
    mockConfig = { contextEntityId: "folder-1", contextRoomScopesRounds: true };
    mockContextFolders = [room("r1"), room("r2")];
    expect(renderHook(useRoundContextEntityId).result.current).toBe("r1");
  });

  it("lets a context folder win over the rooms", () => {
    mockConfig = { contextEntityId: "folder-1", contextRoomScopesRounds: true };
    mockContextFolders = [room("r1")];
    mockFolderContext = room("f9");
    expect(renderHook(useRoundContextEntityId).result.current).toBe("f9");
  });
});
