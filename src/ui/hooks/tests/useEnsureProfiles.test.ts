import { beforeEach, describe, expect, it, vi } from "vitest";

type EffectFn = () => undefined | (() => void);
const effectCallbacks: EffectFn[] = [];

vi.mock("react", () => ({
  useEffect: (fn: EffectFn) => {
    effectCallbacks.push(fn);
  },
}));

const mockInit = vi.fn(() => Promise.resolve());
const mockEnsureProfiles = vi.fn(() => Promise.resolve());

type ProfilesState = {
  init: typeof mockInit;
  ensureProfiles: typeof mockEnsureProfiles;
};
const mockStores = {
  useProfilesStore: (selector: (s: ProfilesState) => unknown) =>
    selector({ init: mockInit, ensureProfiles: mockEnsureProfiles }),
};

vi.mock("../../store/context", () => ({
  useStores: () => mockStores,
}));

import useEnsureProfiles from "../useEnsureProfiles";

describe("useEnsureProfiles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    effectCallbacks.length = 0;
  });

  it("calls profiles store init on mount", async () => {
    useEnsureProfiles();
    for (const fn of effectCallbacks) fn();
    expect(mockInit).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    // The chat leaves the catalogue to its model picker.
    expect(mockEnsureProfiles).not.toHaveBeenCalled();
  });

  it("loads the full catalogue after init with { full: true }", async () => {
    useEnsureProfiles({ full: true });
    for (const fn of effectCallbacks) fn();
    expect(mockInit).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(mockEnsureProfiles).toHaveBeenCalledTimes(1);
  });

  it("registers exactly one effect callback", () => {
    useEnsureProfiles();
    expect(effectCallbacks.length).toBe(1);
  });
});
