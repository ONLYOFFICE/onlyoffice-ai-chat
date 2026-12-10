// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";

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
  selectedFolderContexts: Ref[];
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

vi.mock("../../../components/icon", () => ({
  Icon: ({ name }: { name: string }) => <i data-icon={name} />,
}));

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

import {
  offeredSkillSets,
  useSourceMenus,
} from "../sub-components/ComposerSourceMenus";
import {
  WidgetConfigProvider,
  type WidgetConfig,
} from "../../../../widget-config";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";

const closeMenu = vi.fn();

// The built-in lists start their engine read on mount; the rows are read
// once it has landed.
// A source list's rows are menu items: they are drawn inside an open menu.
const inMenu = (node: ReactNode) => (
  <Menu.Root open modal={false}>
    <Menu.Trigger />
    <Menu.Content>{node}</Menu.Content>
  </Menu.Root>
);

const renderMenus = async (config: WidgetConfig = {}) => {
  const { result } = renderHook(() => useSourceMenus(closeMenu), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <WidgetConfigProvider config={config}>{children}</WidgetConfigProvider>
    ),
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return result.current;
};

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
      selectedFolderContexts: [],
    };
  });

  describe("host lists", () => {
    it("lists the host's rows under Skill sets, ticked as the host says", async () => {
      const { skills } = await renderMenus({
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

    it("heads the Knowledge bases and Data sources levels with a caption and a hint", async () => {
      const { skills, knowledge, dataSources } = await renderMenus({
        composerSkills: [{ id: "a", text: "Legal" }],
        composerKnowledge: [{ id: "a", text: "Wiki" }],
        composerDataSources: [{ id: "a", text: "Reports" }],
      });
      // The Skill sets level is headed only as the slash menu's list.
      expect(skills?.subMenuHeader).toBeUndefined();
      render(
        inMenu(
          <>
            {knowledge?.subMenuContent}
            {dataSources?.subMenuContent}
          </>
        )
      );
      expect(
        screen.getByTestId("attachment-menu-knowledge-title")
      ).toHaveTextContent("KnowledgeBases");
      expect(
        screen.getByTestId("attachment-menu-knowledge-hint")
      ).toHaveTextContent("KnowledgeBasesHint");
      expect(
        screen.getByTestId("attachment-menu-data-sources-title")
      ).toHaveTextContent("DataSources");
      expect(
        screen.getByTestId("attachment-menu-data-sources-hint")
      ).toHaveTextContent("DataSourcesHint");
    });

    it("draws a source as the Skill sets level draws a set: its name in the set's weight, its bin shown on the row", async () => {
      const { knowledge } = await renderMenus({
        composerKnowledge: [
          {
            id: "a",
            text: "Wiki",
            icon: "btn-room",
            trailingAction: {
              icon: "btn-remove",
              label: "Remove Wiki",
              onClick: vi.fn(),
            },
          },
          { id: "manage", text: "Manage", tone: "link", onClick: vi.fn() },
        ],
      });
      // No dropdown rows: the level is the list itself.
      expect(knowledge?.subMenu).toBeUndefined();
      render(inMenu(knowledge?.subMenuContent));
      const [row, manage] = screen.getAllByTestId(
        "attachment-menu-knowledge-item"
      );
      expect(row).toHaveTextContent("Wiki");
      expect(row.className).toContain("font-semibold");
      expect(row.className).toContain("group/set");
      const bin = screen.getByRole("button", { name: "Remove Wiki" });
      expect(bin.className).toContain("group-hover/set:opacity-100");
      expect(manage.tagName).toBe("BUTTON");
      expect(manage).toHaveTextContent("Manage");
      expect(manage.className).not.toContain("font-semibold");
    });

    it("says the Working folders list is empty above its Manage row, and only there", async () => {
      const manage = { id: "m", text: "Manage", tone: "link" as const };
      const { knowledge, dataSources } = await renderMenus({
        composerKnowledge: [manage],
        composerDataSources: [manage],
      });
      render(
        inMenu(
          <>
            {knowledge?.subMenuContent}
            {dataSources?.subMenuContent}
          </>
        )
      );
      expect(
        screen.getByTestId("attachment-menu-data-sources-empty")
      ).toHaveTextContent("DataSourcesEmpty");
      expect(
        screen.queryByTestId("attachment-menu-knowledge-empty")
      ).not.toBeInTheDocument();
    });

    it("says nothing about an empty list once a folder is connected", async () => {
      const { dataSources } = await renderMenus({
        composerDataSources: [
          { id: "a", text: "Reports" },
          { id: "m", text: "Manage", tone: "link" },
        ],
      });
      render(inMenu(dataSources?.subMenuContent));
      expect(
        screen.queryByTestId("attachment-menu-data-sources-empty")
      ).not.toBeInTheDocument();
    });

    it("closes the menu and runs the row's click", async () => {
      const onClick = vi.fn();
      const { knowledge } = await renderMenus({
        composerKnowledge: [{ id: "a", text: "Wiki", onClick }],
      });
      expect(knowledge?.text).toBe("KnowledgeBases");
      render(inMenu(knowledge?.subMenuContent));
      fireEvent.click(screen.getByTestId("attachment-menu-knowledge-item"));
      await flush();
      expect(closeMenu).toHaveBeenCalledTimes(1);
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it("logs a row whose click fails", async () => {
      const { dataSources } = await renderMenus({
        composerDataSources: [
          {
            id: "a",
            text: "Drive",
            onClick: () => Promise.reject(new Error("x")),
          },
        ],
      });
      expect(dataSources?.text).toBe("DataSources");
      render(inMenu(dataSources?.subMenuContent));
      fireEvent.click(screen.getByTestId("attachment-menu-data-sources-item"));
      await flush();
      expect(mockLoggerError).toHaveBeenCalled();
    });

    it("runs a row's bin alone, keeping the menu open", async () => {
      const onRemove = vi.fn();
      const onOpen = vi.fn();
      const { dataSources } = await renderMenus({
        composerDataSources: [
          {
            id: "a",
            text: "Reports",
            onClick: onOpen,
            trailingAction: {
              icon: "btn-remove",
              label: "Remove Reports",
              onClick: onRemove,
            },
          },
        ],
      });
      render(inMenu(dataSources?.subMenuContent));
      const bin = screen.getByTestId(
        "attachment-menu-data-sources-item-action"
      );
      expect(bin).toHaveAccessibleName("Remove Reports");
      fireEvent.click(bin);
      await flush();
      expect(onRemove).toHaveBeenCalledTimes(1);
      expect(onOpen).not.toHaveBeenCalled();
      expect(closeMenu).not.toHaveBeenCalled();
    });

    it("marks the source the host checks", async () => {
      const { knowledge } = await renderMenus({
        composerKnowledge: [
          { id: "a", text: "Wiki", checked: true },
          { id: "b", text: "Docs", checked: false },
          { id: "c", text: "Notes" },
        ],
      });
      render(inMenu(knowledge?.subMenuContent));
      const [on, off, plain] = screen.getAllByTestId(
        "attachment-menu-knowledge-item"
      );
      expect(on).toHaveAttribute("role", "menuitemcheckbox");
      expect(on).toHaveAttribute("aria-checked", "true");
      expect(on.querySelector('[data-icon="checked"]')).not.toBeNull();
      expect(off).toHaveAttribute("aria-checked", "false");
      expect(off.querySelector('[data-icon="checked"]')).toBeNull();
      expect(plain).toHaveAttribute("role", "menuitem");
      expect(plain).not.toHaveAttribute("aria-checked");
    });

    it("reaches the rows from the keyboard: Enter opens one, Delete runs its bin", async () => {
      const onOpen = vi.fn();
      const onRemove = vi.fn();
      const { knowledge } = await renderMenus({
        composerKnowledge: [
          {
            id: "a",
            text: "Wiki",
            onClick: onOpen,
            trailingAction: {
              icon: "btn-remove",
              label: "Remove Wiki",
              onClick: onRemove,
            },
          },
        ],
      });
      render(inMenu(knowledge?.subMenuContent));
      const row = screen.getByTestId("attachment-menu-knowledge-item");
      expect(row).toHaveAttribute("role", "menuitem");
      expect(row).toHaveAttribute("tabindex");
      fireEvent.keyDown(row, { key: "Delete" });
      await flush();
      expect(onRemove).toHaveBeenCalledTimes(1);
      expect(onOpen).not.toHaveBeenCalled();
      fireEvent.keyDown(row, { key: "Enter" });
      await flush();
      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(closeMenu).toHaveBeenCalledTimes(1);
    });

    it("logs a bin that fails", async () => {
      const { knowledge } = await renderMenus({
        composerKnowledge: [
          {
            id: "a",
            text: "Wiki",
            trailingAction: {
              icon: "btn-remove",
              label: "Remove Wiki",
              onClick: () => Promise.reject(new Error("x")),
            },
          },
        ],
      });
      render(inMenu(knowledge?.subMenuContent));
      fireEvent.click(
        screen.getByTestId("attachment-menu-knowledge-item-action")
      );
      await flush();
      expect(mockLoggerError).toHaveBeenCalled();
    });

    it("keeps the dropdown rows for a list of sources with a second level", async () => {
      const { knowledge } = await renderMenus({
        composerKnowledge: [
          { id: "g", text: "Group", items: [{ id: "a", text: "Wiki" }] },
        ],
      });
      expect(knowledge?.subMenuContent).toBeUndefined();
      expect(texts(knowledge?.subMenu)).toEqual(["Group"]);
    });

    it("passes the link tone of a Manage row", async () => {
      const onManage = vi.fn();
      const { skills } = await renderMenus({
        composerSkills: [
          { id: "a", text: "Legal" },
          { id: "manage", text: "Manage", tone: "link", onClick: onManage },
        ],
      });
      expect(skills?.subMenu?.[0].tone).toBeUndefined();
      expect(skills?.subMenu?.[1].tone).toBe("link");
      click(skills?.subMenu?.[1]);
      await flush();
      expect(closeMenu).toHaveBeenCalledTimes(1);
      expect(onManage).toHaveBeenCalledTimes(1);
    });

    it("opens a second level and stops there", async () => {
      const leaf = vi.fn();
      const { skills } = await renderMenus({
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

    it("treats an empty second level as a leaf", async () => {
      const { skills } = await renderMenus({
        composerSkills: [{ id: "a", text: "A", items: [] }],
      });
      expect(skills?.subMenu?.[0].subMenu).toBeUndefined();
    });

    it("drops separators at the edges and doubled ones", async () => {
      const { skills } = await renderMenus({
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

    it("drops a run of separators at the end", async () => {
      const { skills } = await renderMenus({
        composerSkills: [
          { id: "a", text: "A" },
          { id: "s1", text: "", isSeparator: true },
          { id: "s2", text: "", isSeparator: true },
        ],
      });
      expect(texts(skills?.subMenu)).toEqual(["A"]);
    });

    it("drops a section the host passes empty, and reads nothing", async () => {
      const { skills, knowledge, dataSources } = await renderMenus({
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

    it("drops every section while the host hides the composer context", async () => {
      const { skills, knowledge, dataSources } = await renderMenus({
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

  describe("the shared skill list", () => {
    const sales = { cloud: "docspace", room: { id: "10", name: "Sales" } };
    type ListProps = {
      onManage?: () => void;
      offered?: { cloud: string; room: { id: string }; label?: string }[];
    };
    const listProps = (row: DropDownItemProps | null) =>
      (row?.subMenuContent as { props: ListProps } | undefined)?.props;

    it("opens the slash menu's list instead of the host's rows", async () => {
      mockClouds.selectedContextFolders = [sales];
      const { skills } = await renderMenus({
        composerSkillList: true,
        composerSkills: [{ id: "a", text: "Ignored" }],
      });
      expect(skills?.text).toBe("SkillSets");
      expect(skills?.subMenu).toBeUndefined();
      expect(
        (skills?.subMenuContent as { type?: { name?: string } }).type?.name
      ).toBe("ComposerSkillsList");
      expect(skills?.subMenuMaxWidth).toContain("--chat-skills-menu-width");
      expect(listProps(skills)?.onManage).toBeUndefined();
    });

    it("reads nothing and offers nothing for a host with its own picker", async () => {
      mockClouds.contextFolders = [{ cloud: "docspace", rooms: [sales.room] }];
      const { skills } = await renderMenus({
        composerSkillList: true,
        onManageSkillSets: vi.fn(),
      });
      expect(mockFetchContextFolders).not.toHaveBeenCalled();
      expect(listProps(skills)?.offered).toEqual([]);
    });

    it("offers the engine's sets not connected yet to a host that asks for it", async () => {
      const legal = { id: "11", name: "Legal" };
      const wiki = { id: "12", name: "Wiki" };
      mockClouds.contextFolders = [
        { cloud: "c1", rooms: [sales.room, legal] },
        { cloud: "c2", rooms: [wiki] },
      ];
      mockClouds.selectedContextFolders = [{ cloud: "c1", room: sales.room }];
      const { skills } = await renderMenus({
        composerSkillList: true,
        composerOfferSkillSets: true,
      });
      expect(mockFetchContextFolders).toHaveBeenCalledTimes(1);
      expect(listProps(skills)?.offered).toEqual([
        { cloud: "c1", room: legal },
        { cloud: "c2", room: wiki },
      ]);
    });

    it("has a row to connect a first set from", async () => {
      mockClouds.contextFolders = [{ cloud: "c1", rooms: [sales.room] }];
      const { skills } = await renderMenus({
        composerSkillList: true,
        composerOfferSkillSets: true,
      });
      expect(skills?.text).toBe("SkillSets");
      expect(listProps(skills)?.offered).toHaveLength(1);
    });

    it("offers nothing to a host that locks the sets by leaving the pickers out", async () => {
      // DocSpace inside an agent, for a member who may not change it.
      mockClouds.contextFolders = [{ cloud: "docspace", rooms: [sales.room] }];
      const locked = await renderMenus({
        composerSkillList: true,
        hideContextRoomDisconnect: true,
      });
      expect(mockFetchContextFolders).not.toHaveBeenCalled();
      expect(locked.skills).toBeNull();

      mockClouds.selectedContextFolders = [sales];
      const withSet = await renderMenus({
        composerSkillList: true,
        hideContextRoomDisconnect: true,
      });
      expect(listProps(withSet.skills)?.offered).toEqual([]);
      expect(mockFetchContextFolders).not.toHaveBeenCalled();
    });

    it("offers nothing to a host with a picker, even when it asks", async () => {
      mockClouds.contextFolders = [{ cloud: "docspace", rooms: [sales.room] }];
      const { skills } = await renderMenus({
        composerSkillList: true,
        composerOfferSkillSets: true,
        onPickContextRooms: vi.fn(),
      });
      expect(mockFetchContextFolders).not.toHaveBeenCalled();
      expect(listProps(skills)?.offered).toEqual([]);
    });

    it("closes the menu before Manage skill sets opens the host's form, else its picker", async () => {
      const onManageSkillSets = vi.fn();
      const onPickContextRooms = vi.fn();
      const own = await renderMenus({
        composerSkillList: true,
        onManageSkillSets,
        onPickContextRooms,
      });
      listProps(own.skills)?.onManage?.();
      expect(closeMenu).toHaveBeenCalledTimes(1);
      expect(onManageSkillSets).toHaveBeenCalledTimes(1);
      expect(onPickContextRooms).not.toHaveBeenCalled();

      const picker = await renderMenus({
        composerSkillList: true,
        onPickContextRooms,
      });
      listProps(picker.skills)?.onManage?.();
      expect(onPickContextRooms).toHaveBeenCalledTimes(1);
    });

    it("has no row with no set connected and nothing to connect one", async () => {
      expect(
        (await renderMenus({ composerSkillList: true })).skills
      ).toBeNull();
    });
  });

  describe("built-in Skill sets", () => {
    const legal = { id: "1", name: "Legal" };
    const sales = { id: "2", name: "Sales" };

    it("lists the engine's rooms per cloud, ticks the connected ones and switches them", async () => {
      mockClouds.contextFolders = [{ cloud: "c1", rooms: [legal, sales] }];
      mockClouds.selectedContextFolders = [{ cloud: "c1", room: legal }];
      const { skills } = await renderMenus();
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

    it("lists the rooms at the first level without the clouds", async () => {
      mockClouds.contextFolders = [{ cloud: "c1", rooms: [legal, sales] }];
      const { skills } = await renderMenus({ hideContextClouds: true });
      expect(texts(skills?.subMenu)).toEqual(["Legal", "Sales"]);
    });

    it("keeps a connected room the list no longer offers", async () => {
      mockClouds.selectedContextFolders = [{ cloud: "c1", room: legal }];
      const { skills } = await renderMenus({ hideContextClouds: true });
      expect(texts(skills?.subMenu)).toEqual(["Legal"]);
      expect(skills?.subMenu?.[0].checked).toBe(true);
    });

    it("does not disconnect with hideContextRoomDisconnect", async () => {
      mockClouds.contextFolders = [{ cloud: "c1", rooms: [legal] }];
      mockClouds.selectedContextFolders = [{ cloud: "c1", room: legal }];
      const { skills } = await renderMenus({
        hideContextClouds: true,
        hideContextRoomDisconnect: true,
      });
      click(skills?.subMenu?.[0]);
      expect(mockDeselectContextFolder).not.toHaveBeenCalled();
    });

    it("is a disabled row that opens nothing while the rooms are being read", async () => {
      let release!: () => void;
      mockFetchContextFolders.mockImplementationOnce(
        () =>
          new Promise<void>((r) => {
            release = r;
          })
      );
      mockClouds.contextFolders = [{ cloud: "c1", rooms: [legal] }];
      const { result } = renderHook(() => useSourceMenus(closeMenu));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(result.current.skills).toMatchObject({
        text: "SkillSets",
        disabled: true,
      });
      expect(result.current.skills?.subMenu).toBeUndefined();
      await act(async () => {
        release();
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(result.current.skills?.disabled).toBeUndefined();
      expect(result.current.skills?.subMenu).toHaveLength(1);
    });

    it("has no row with no rooms to offer", async () => {
      expect((await renderMenus()).skills).toBeNull();
    });

    it("opens the host's picker straight from the row while nothing is connected", async () => {
      const onPickContextRooms = vi.fn();
      const { skills } = await renderMenus({ onPickContextRooms });
      expect(mockFetchContextFolders).not.toHaveBeenCalled();
      expect(skills?.subMenu).toBeUndefined();
      click(skills ?? undefined);
      expect(closeMenu).toHaveBeenCalledTimes(1);
      expect(onPickContextRooms).toHaveBeenCalledTimes(1);
    });

    it("lists the connected rooms, the host's picker and the way out", async () => {
      const onPickContextRooms = vi.fn();
      const onOpenContextRoom = vi.fn();
      mockClouds.selectedContextFolders = [{ cloud: "c1", room: legal }];
      const { skills } = await renderMenus({
        onPickContextRooms,
        onOpenContextRoom,
      });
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

    it("lists the engine's bases under their clouds and switches them", async () => {
      const handbook = { id: "8", name: "Handbook" };
      mockClouds.knowledgeFolders = [
        { cloud: "c1", rooms: [wiki] },
        { cloud: "c2", rooms: [handbook] },
      ];
      mockClouds.selectedKnowledgeFolders = [{ cloud: "c2", room: handbook }];
      const { knowledge } = await renderMenus();
      expect(mockFetchKnowledgeFolders).toHaveBeenCalledTimes(1);
      expect(texts(knowledge?.subMenu)).toEqual(["c1", "c2"]);
      const [c1, c2] = knowledge?.subMenu ?? [];
      expect(texts(c1?.subMenu)).toEqual(["Wiki"]);
      expect(c2?.subMenu?.map((row) => row.checked)).toEqual([true]);

      click(c1?.subMenu?.[0]);
      expect(mockSelectKnowledgeFolder).toHaveBeenCalledWith("c1", wiki);
      click(c2?.subMenu?.[0]);
      expect(mockDeselectKnowledgeFolder).toHaveBeenCalledWith("c2", "8");
    });

    it("lists the bases at the first level without the clouds", async () => {
      mockClouds.knowledgeFolders = [{ cloud: "c1", rooms: [wiki] }];
      const { knowledge } = await renderMenus({ hideContextClouds: true });
      expect(texts(knowledge?.subMenu)).toEqual(["Wiki"]);
      click(knowledge?.subMenu?.[0]);
      expect(mockSelectKnowledgeFolder).toHaveBeenCalledWith("c1", wiki);
    });

    it("offers only the way out once the picker is switched off", async () => {
      mockClouds.knowledgeFolders = [{ cloud: "c1", rooms: [wiki] }];
      expect(
        (await renderMenus({ hideKnowledgePicker: true })).knowledge
      ).toBeNull();
      expect(mockFetchKnowledgeFolders).not.toHaveBeenCalled();

      mockClouds.selectedKnowledgeFolders = [{ cloud: "c1", room: wiki }];
      const { knowledge } = await renderMenus({
        hideKnowledgePicker: true,
        onPickKnowledgeRooms: vi.fn(),
      });
      expect(texts(knowledge?.subMenu)).toEqual([
        "Wiki",
        "|",
        "DisconnectKnowledge",
      ]);
    });

    it("has no row with the picker switched off and nothing connected", async () => {
      const { knowledge } = await renderMenus({
        hideKnowledgePicker: true,
        onPickKnowledgeRooms: vi.fn(),
      });
      expect(knowledge).toBeNull();
    });
  });

  describe("built-in Data sources", () => {
    const folder = { id: "9", name: "Reports" };

    it("has no row without a folder or a picker", async () => {
      expect((await renderMenus()).dataSources).toBeNull();
    });

    it("carries the sliders icon, whatever builds the list", async () => {
      const builtIn = await renderMenus({ onPickFolderContext: vi.fn() });
      expect(builtIn.dataSources?.icon).toBe("source-data");
      const fromHost = await renderMenus({
        composerDataSources: [{ id: "a", text: "Reports" }],
      });
      expect(fromHost.dataSources?.icon).toBe("source-data");
    });

    it("opens the host's folder picker from the row", async () => {
      const onPickFolderContext = vi.fn();
      const { dataSources } = await renderMenus({ onPickFolderContext });
      click(dataSources ?? undefined);
      expect(onPickFolderContext).toHaveBeenCalledTimes(1);
    });

    it("labels the connected folder with its path when it has one", async () => {
      mockClouds.selectedFolderContexts = [
        {
          cloud: "c1",
          room: { ...folder, path: "My documents/Reports" } as typeof folder,
        },
      ];
      const { dataSources } = await renderMenus();
      expect(dataSources?.subMenu?.[0].text).toBe("My documents/Reports");
    });

    it("lists the connected folder, the picker and the way out", async () => {
      mockClouds.selectedFolderContexts = [{ cloud: "c1", room: folder }];
      const onOpenFolderContext = vi.fn();
      const { dataSources } = await renderMenus({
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

describe("offeredSkillSets", () => {
  const room = (id: string) => ({ id, name: id });

  it("leaves out the connected sets and keeps each set's cloud", () => {
    const folders = [
      { cloud: "A", rooms: [room("a1"), room("a2")] },
      { cloud: "B", rooms: [room("a1")] },
    ];
    // B's set shares its id with A's connected one: it is still offered.
    expect(
      offeredSkillSets(folders, [{ cloud: "A", room: room("a1") }])
    ).toEqual([
      { cloud: "A", room: room("a2") },
      { cloud: "B", room: room("a1") },
    ]);
  });
});
