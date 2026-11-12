// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: "en" } }),
}));

vi.mock("../../../../hooks/useDirection", () => ({
  useDirection: () => ({ isRTL: false, direction: "ltr" }),
}));

const mockLoggerError = vi.fn();
vi.mock("../../../../shared/logger", () => ({
  default: {
    error: (...args: unknown[]) => mockLoggerError(...args),
    warn: () => {},
    log: () => {},
    info: () => {},
  },
}));

type Room = { id: string; name: string };
type Ref = { cloud: string; room: Room };

let mockClouds: {
  contextFolders: { cloud: string; rooms: Room[] }[];
  selectedContextFolders: Ref[];
  knowledgeFolders: { cloud: string; rooms: Room[] }[];
  selectedKnowledgeFolders: Ref[];
  selectedFolderContext: Ref | null;
};
const mockFetchContextFolders = vi.fn(() => Promise.resolve());
const mockFetchKnowledgeFolders = vi.fn(() => Promise.resolve());
const mockSelectContextFolder = vi.fn();
const mockDeselectContextFolder = vi.fn();
const mockClearContextFolder = vi.fn();
const mockSelectKnowledgeFolder = vi.fn();
const mockDeselectKnowledgeFolder = vi.fn();
const mockClearKnowledgeFolder = vi.fn();
const mockClearFolderContext = vi.fn();

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useCloudsStore: (selector: (s: unknown) => unknown) =>
      selector({
        ...mockClouds,
        fetchContextFolders: mockFetchContextFolders,
        fetchKnowledgeFolders: mockFetchKnowledgeFolders,
        selectContextFolder: mockSelectContextFolder,
        deselectContextFolder: mockDeselectContextFolder,
        clearContextFolder: mockClearContextFolder,
        selectKnowledgeFolder: mockSelectKnowledgeFolder,
        deselectKnowledgeFolder: mockDeselectKnowledgeFolder,
        clearKnowledgeFolder: mockClearKnowledgeFolder,
        clearFolderContext: mockClearFolderContext,
      }),
  }),
}));

import { useSourceMenus } from "../sub-components/ComposerSourceMenus";
import {
  WidgetConfigProvider,
  type WidgetConfig,
} from "../../../../widget-config";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";

const closeMenu = vi.fn();

const renderMenus = (config: WidgetConfig = {}) =>
  renderHook(() => useSourceMenus(closeMenu), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <WidgetConfigProvider config={config}>{children}</WidgetConfigProvider>
    ),
  }).result.current;

const texts = (rows: DropDownItemProps[] | undefined) =>
  (rows ?? []).map((row) => (row.isSeparator ? "|" : row.text));

const click = (row: DropDownItemProps | undefined) =>
  act(() => {
    row?.onClick(new Event("click"));
  });

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)));

describe("useSourceMenus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockClouds = {
      contextFolders: [],
      selectedContextFolders: [],
      knowledgeFolders: [],
      selectedKnowledgeFolders: [],
      selectedFolderContext: null,
    };
  });

  describe("host lists", () => {
    it("lists the host's rows under Skill sets, ticked as the host says", () => {
      const { skills } = renderMenus({
        composerSkills: [
          { id: "a", text: "Legal", checked: true, icon: "btn-rename" },
          { id: "b", text: "Sales" },
        ],
      });
      expect(skills?.text).toBe("SkillSets");
      expect(skills?.["data-testid"]).toBe("attachment-menu-skills");
      expect(texts(skills?.subMenu)).toEqual(["Legal", "Sales"]);
      expect(skills?.subMenu?.[0]).toMatchObject({
        id: "skills:a",
        checked: true,
        icon: "btn-rename",
        "data-testid": "attachment-menu-skills-item",
      });
      expect(skills?.subMenu?.[1].checked).toBeUndefined();
    });

    it("closes the menu and runs the row's click", async () => {
      const onClick = vi.fn();
      const { knowledge } = renderMenus({
        composerKnowledge: [{ id: "a", text: "Wiki", onClick }],
      });
      expect(knowledge?.text).toBe("KnowledgeBases");
      click(knowledge?.subMenu?.[0]);
      await flush();
      expect(closeMenu).toHaveBeenCalledTimes(1);
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it("logs a row whose click fails", async () => {
      const { dataSources } = renderMenus({
        composerDataSources: [
          {
            id: "a",
            text: "Drive",
            onClick: () => Promise.reject(new Error("x")),
          },
        ],
      });
      expect(dataSources?.text).toBe("DataSources");
      click(dataSources?.subMenu?.[0]);
      await flush();
      expect(mockLoggerError).toHaveBeenCalled();
    });

    it("opens a second level and stops there", async () => {
      const leaf = vi.fn();
      const { skills } = renderMenus({
        composerSkills: [
          {
            id: "group",
            text: "Group",
            onClick: vi.fn(),
            items: [
              {
                id: "deep",
                text: "Deep",
                onClick: leaf,
                items: [{ id: "third", text: "Third level" }],
              },
            ],
          },
        ],
      });
      const group = skills?.subMenu?.[0];
      expect(texts(group?.subMenu)).toEqual(["Deep"]);
      // A row that opens a level does not run its own click.
      click(group);
      expect(closeMenu).not.toHaveBeenCalled();

      const deep = group?.subMenu?.[0];
      expect(deep?.subMenu).toBeUndefined();
      click(deep);
      await flush();
      expect(leaf).toHaveBeenCalledTimes(1);
      expect(closeMenu).toHaveBeenCalledTimes(1);
    });

    it("treats an empty second level as a leaf", () => {
      const { skills } = renderMenus({
        composerSkills: [{ id: "a", text: "A", items: [] }],
      });
      expect(skills?.subMenu?.[0].subMenu).toBeUndefined();
    });

    it("drops separators at the edges and doubled ones", () => {
      const { skills } = renderMenus({
        composerSkills: [
          { id: "s0", text: "", isSeparator: true },
          { id: "a", text: "A" },
          { id: "s1", text: "", isSeparator: true },
          { id: "s2", text: "", isSeparator: true },
          { id: "b", text: "B" },
          { id: "s3", text: "", isSeparator: true },
        ],
      });
      expect(texts(skills?.subMenu)).toEqual(["A", "|", "B"]);
    });

    it("drops a run of separators at the end", () => {
      const { skills } = renderMenus({
        composerSkills: [
          { id: "a", text: "A" },
          { id: "s1", text: "", isSeparator: true },
          { id: "s2", text: "", isSeparator: true },
        ],
      });
      expect(texts(skills?.subMenu)).toEqual(["A"]);
    });

    it("drops a section the host passes empty, and reads nothing", () => {
      const { skills, knowledge, dataSources } = renderMenus({
        composerSkills: [],
        composerKnowledge: [],
        composerDataSources: [],
      });
      expect(skills).toBeNull();
      expect(knowledge).toBeNull();
      expect(dataSources).toBeNull();
      expect(mockFetchContextFolders).not.toHaveBeenCalled();
      expect(mockFetchKnowledgeFolders).not.toHaveBeenCalled();
    });

    it("drops every section while the host hides the composer context", () => {
      const { skills, knowledge, dataSources } = renderMenus({
        hideComposerContext: true,
        composerSkills: [{ id: "a", text: "A" }],
        composerKnowledge: [{ id: "b", text: "B" }],
        composerDataSources: [{ id: "c", text: "C" }],
      });
      expect(skills).toBeNull();
      expect(knowledge).toBeNull();
      expect(dataSources).toBeNull();
      expect(mockFetchContextFolders).not.toHaveBeenCalled();
    });
  });

  describe("built-in Skill sets", () => {
    const legal = { id: "1", name: "Legal" };
    const sales = { id: "2", name: "Sales" };

    it("lists the engine's rooms per cloud, ticks the connected ones and switches them", () => {
      mockClouds.contextFolders = [{ cloud: "c1", rooms: [legal, sales] }];
      mockClouds.selectedContextFolders = [{ cloud: "c1", room: legal }];
      const { skills } = renderMenus();
      expect(mockFetchContextFolders).toHaveBeenCalledTimes(1);

      const cloud = skills?.subMenu?.[0];
      expect(cloud?.text).toBe("c1");
      expect(texts(cloud?.subMenu)).toEqual(["Legal", "Sales"]);
      expect(cloud?.subMenu?.map((row) => row.checked)).toEqual([true, false]);

      click(cloud?.subMenu?.[0]);
      expect(mockDeselectContextFolder).toHaveBeenCalledWith("c1", "1");
      click(cloud?.subMenu?.[1]);
      expect(mockSelectContextFolder).toHaveBeenCalledWith("c1", sales);
      expect(closeMenu).toHaveBeenCalledTimes(2);
    });

    it("lists the rooms at the first level without the clouds", () => {
      mockClouds.contextFolders = [{ cloud: "c1", rooms: [legal, sales] }];
      const { skills } = renderMenus({ hideContextClouds: true });
      expect(texts(skills?.subMenu)).toEqual(["Legal", "Sales"]);
    });

    it("keeps a connected room the list no longer offers", () => {
      mockClouds.selectedContextFolders = [{ cloud: "c1", room: legal }];
      const { skills } = renderMenus({ hideContextClouds: true });
      expect(texts(skills?.subMenu)).toEqual(["Legal"]);
      expect(skills?.subMenu?.[0].checked).toBe(true);
    });

    it("does not disconnect with hideContextRoomDisconnect", () => {
      mockClouds.contextFolders = [{ cloud: "c1", rooms: [legal] }];
      mockClouds.selectedContextFolders = [{ cloud: "c1", room: legal }];
      const { skills } = renderMenus({
        hideContextClouds: true,
        hideContextRoomDisconnect: true,
      });
      click(skills?.subMenu?.[0]);
      expect(mockDeselectContextFolder).not.toHaveBeenCalled();
    });

    it("has no row with no rooms to offer", () => {
      expect(renderMenus().skills).toBeNull();
    });

    it("opens the host's picker straight from the row while nothing is connected", () => {
      const onPickContextRooms = vi.fn();
      const { skills } = renderMenus({ onPickContextRooms });
      expect(mockFetchContextFolders).not.toHaveBeenCalled();
      expect(skills?.subMenu).toBeUndefined();
      click(skills ?? undefined);
      expect(closeMenu).toHaveBeenCalledTimes(1);
      expect(onPickContextRooms).toHaveBeenCalledTimes(1);
    });

    it("lists the connected rooms, the host's picker and the way out", () => {
      const onPickContextRooms = vi.fn();
      const onOpenContextRoom = vi.fn();
      mockClouds.selectedContextFolders = [{ cloud: "c1", room: legal }];
      const { skills } = renderMenus({ onPickContextRooms, onOpenContextRoom });
      expect(texts(skills?.subMenu)).toEqual([
        "Legal",
        "|",
        "ChangeRooms",
        "DisconnectRoom",
      ]);
      click(skills?.subMenu?.[0]);
      expect(onOpenContextRoom).toHaveBeenCalledWith("c1", legal);
      click(skills?.subMenu?.[2]);
      expect(onPickContextRooms).toHaveBeenCalledTimes(1);
      click(skills?.subMenu?.[3]);
      expect(mockDeselectContextFolder).toHaveBeenCalledWith("c1", "1");
    });
  });

  describe("built-in Knowledge bases", () => {
    const wiki = { id: "7", name: "Wiki" };

    it("lists the engine's bases at the first level and switches them", () => {
      mockClouds.knowledgeFolders = [{ cloud: "c1", rooms: [wiki] }];
      const { knowledge } = renderMenus();
      expect(mockFetchKnowledgeFolders).toHaveBeenCalledTimes(1);
      expect(texts(knowledge?.subMenu)).toEqual(["Wiki"]);
      click(knowledge?.subMenu?.[0]);
      expect(mockSelectKnowledgeFolder).toHaveBeenCalledWith("c1", wiki);
    });

    it("offers only the way out once the picker is switched off", () => {
      mockClouds.knowledgeFolders = [{ cloud: "c1", rooms: [wiki] }];
      expect(renderMenus({ hideKnowledgePicker: true }).knowledge).toBeNull();
      expect(mockFetchKnowledgeFolders).not.toHaveBeenCalled();

      mockClouds.selectedKnowledgeFolders = [{ cloud: "c1", room: wiki }];
      const { knowledge } = renderMenus({
        hideKnowledgePicker: true,
        onPickKnowledgeRooms: vi.fn(),
      });
      expect(texts(knowledge?.subMenu)).toEqual([
        "Wiki",
        "|",
        "DisconnectKnowledge",
      ]);
    });

    it("has no row with the picker switched off and nothing connected", () => {
      const { knowledge } = renderMenus({
        hideKnowledgePicker: true,
        onPickKnowledgeRooms: vi.fn(),
      });
      expect(knowledge).toBeNull();
    });
  });

  describe("built-in Data sources", () => {
    const folder = { id: "9", name: "Reports" };

    it("has no row without a folder or a picker", () => {
      expect(renderMenus().dataSources).toBeNull();
    });

    it("opens the host's folder picker from the row", () => {
      const onPickFolderContext = vi.fn();
      const { dataSources } = renderMenus({ onPickFolderContext });
      click(dataSources ?? undefined);
      expect(onPickFolderContext).toHaveBeenCalledTimes(1);
    });

    it("labels the connected folder with its path when it has one", () => {
      mockClouds.selectedFolderContext = {
        cloud: "c1",
        room: { ...folder, path: "My documents/Reports" } as typeof folder,
      };
      const { dataSources } = renderMenus();
      expect(dataSources?.subMenu?.[0].text).toBe("My documents/Reports");
    });

    it("lists the connected folder, the picker and the way out", () => {
      mockClouds.selectedFolderContext = { cloud: "c1", room: folder };
      const onOpenFolderContext = vi.fn();
      const { dataSources } = renderMenus({
        onPickFolderContext: vi.fn(),
        onOpenFolderContext,
      });
      expect(texts(dataSources?.subMenu)).toEqual([
        "Reports",
        "|",
        "ChangeFolder",
        "DisconnectFolderContext",
      ]);
      click(dataSources?.subMenu?.[0]);
      expect(onOpenFolderContext).toHaveBeenCalledWith("c1", folder);
      click(dataSources?.subMenu?.[3]);
      expect(mockClearFolderContext).toHaveBeenCalledTimes(1);
    });
  });
});
