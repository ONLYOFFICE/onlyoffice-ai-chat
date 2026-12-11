// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

vi.mock("../../../providers/ComponentsProvider", () => ({
  useComponents: () => ({
    Button: () => null,
    IconButton: () => null,
  }),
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

const mockSetMode = vi.fn();
vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useServersStore: (selector: (s: unknown) => unknown) =>
      selector({
        toolPermissionMode: "ask",
        setToolPermissionMode: mockSetMode,
      }),
  }),
}));

import { usePermissionsMenuItem } from "../sub-components/permissions-menu";
import {
  WidgetConfigProvider,
  type WidgetConfig,
} from "../../../../widget-config";
import type { DropDownItemProps } from "../../../components/dropdown-item/DropDownItem.types";

const renderItem = (config: WidgetConfig = {}) =>
  renderHook(() => usePermissionsMenuItem(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <WidgetConfigProvider config={config}>{children}</WidgetConfigProvider>
    ),
  }).result.current;

const texts = (rows: DropDownItemProps[] | undefined) =>
  (rows ?? []).map((row) => (row.isSeparator ? "|" : row.text));

describe("usePermissionsMenuItem", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists the three modes alone without host rows", () => {
    const item = renderItem();
    expect(texts(item.subMenu)).toEqual([
      "PermissionsAskEveryTime",
      "PermissionsAutoApprove",
      "PermissionsAllowWithoutAsking",
    ]);
    expect(renderItem({ permissionsMenuItems: [] }).subMenu).toHaveLength(3);
  });

  it("appends the host's rows under a separator, ticked as the host says", () => {
    const item = renderItem({
      permissionsMenuItems: [
        { id: "direct", text: "Apply changes" },
        { id: "review", text: "Apply as tracked changes", checked: true },
      ],
    });
    expect(texts(item.subMenu)).toEqual([
      "PermissionsAskEveryTime",
      "PermissionsAutoApprove",
      "PermissionsAllowWithoutAsking",
      "|",
      "Apply changes",
      "Apply as tracked changes",
    ]);
    expect(item.subMenu?.[4]).toMatchObject({
      checked: undefined,
      "data-testid": "permissions-menu-host-option-direct",
    });
    expect(item.subMenu?.[5]?.checked).toBe(true);
    // The trailing value stays the tool-approval mode.
    expect(item.trailingText).toBe("PermissionsAskEveryTime");
  });

  it("runs a host row's onClick and leaves the tool-approval mode alone", async () => {
    const onClick = vi.fn();
    const item = renderItem({
      permissionsMenuItems: [{ id: "highlight", text: "Show", onClick }],
    });
    await act(async () => {
      item.subMenu?.[4]?.onClick(new Event("click"));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(mockSetMode).not.toHaveBeenCalled();
  });

  it("logs a host row that fails instead of throwing", async () => {
    const item = renderItem({
      permissionsMenuItems: [
        {
          id: "x",
          text: "X",
          onClick: () => Promise.reject(new Error("boom")),
        },
      ],
    });
    await act(async () => {
      item.subMenu?.[4]?.onClick(new Event("click"));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLoggerError).toHaveBeenCalledTimes(1);
  });

  it("keeps the host's separators and drops nested items", () => {
    const item = renderItem({
      permissionsMenuItems: [
        { id: "a", text: "A", items: [{ id: "b", text: "B" }] },
        { id: "sep", text: "", isSeparator: true },
        { id: "c", text: "C" },
      ],
    });
    expect(texts(item.subMenu).slice(3)).toEqual(["|", "A", "|", "C"]);
    expect(item.subMenu?.[4]?.subMenu).toBeUndefined();
  });
});
