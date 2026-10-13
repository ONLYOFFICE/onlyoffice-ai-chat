// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));

vi.mock("../sub-components", () => ({
  Servers: () => <div data-testid="servers" />,
}));

vi.mock("../../../hooks/useEnsureTools", () => ({
  default: () => {},
}));

const setToolPrefsScope = vi.fn();
vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useServersStore: (selector?: (s: unknown) => unknown) => {
      const state = { setToolPrefsScope };
      return selector ? selector(state) : state;
    },
  }),
}));

import McpServersPage from "../index";

describe("McpServersPage", () => {
  beforeEach(() => {
    setToolPrefsScope.mockClear();
  });

  it("renders heading", () => {
    render(<McpServersPage />);
    expect(screen.getByText("MCPServers")).toBeInTheDocument();
  });

  it("renders Servers", () => {
    render(<McpServersPage />);
    expect(screen.getByTestId("servers")).toBeInTheDocument();
  });

  it("leaves the store on the viewer's own list by default", () => {
    render(<McpServersPage />);
    expect(setToolPrefsScope).toHaveBeenCalledWith(undefined);
  });

  it("sets the requested scope on mount and clears it on unmount", () => {
    const { unmount } = render(<McpServersPage toolPrefsScope="tenant" />);
    expect(setToolPrefsScope).toHaveBeenLastCalledWith("tenant");
    unmount();
    expect(setToolPrefsScope).toHaveBeenLastCalledWith(undefined);
  });
});
