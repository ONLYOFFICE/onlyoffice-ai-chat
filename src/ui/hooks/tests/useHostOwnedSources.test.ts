// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

let mockConfig: { hostOwnedSources?: string[] } = {};
const mockSetHostOwnedSources = vi.fn();

vi.mock("../../../widget-config", () => ({
  useWidgetConfig: () => mockConfig,
}));

// One bundle, as the provider hands out.
const mockStores = {
  useCloudsStore: {
    getState: () => ({ setHostOwnedSources: mockSetHostOwnedSources }),
  },
};
vi.mock("../../store/context", () => ({
  useStores: () => mockStores,
}));

import useHostOwnedSources from "../useHostOwnedSources";

describe("useHostOwnedSources", () => {
  beforeEach(() => {
    mockConfig = {};
    mockSetHostOwnedSources.mockClear();
  });

  it("hands the store no lists while the host owns none", () => {
    renderHook(useHostOwnedSources);
    expect(mockSetHostOwnedSources).toHaveBeenCalledWith([]);
  });

  it("hands over the lists the host owns, and nothing more for the same ones", () => {
    mockConfig = { hostOwnedSources: ["knowledgeBases", "skillSets"] };
    const { rerender } = renderHook(useHostOwnedSources);
    expect(mockSetHostOwnedSources).toHaveBeenLastCalledWith([
      "skillSets",
      "knowledgeBases",
    ]);
    mockConfig = { hostOwnedSources: ["skillSets", "knowledgeBases"] };
    rerender();
    expect(mockSetHostOwnedSources).toHaveBeenCalledTimes(1);
    mockConfig = {};
    rerender();
    expect(mockSetHostOwnedSources).toHaveBeenLastCalledWith([]);
  });
});
