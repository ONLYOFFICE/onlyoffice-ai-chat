import { describe, expect, it, vi } from "vitest";
import type { Profile } from "../../../types";
import type { SettingsAdapter } from "../../../shared/settings-adapter";
import {
  DEFAULT_MODELS_SORT,
  getProfileProviderLabel,
  readModelsSort,
  sortProfiles,
  writeModelsSort,
} from "../models-sort";

const profile = (overrides: Partial<Profile>): Profile =>
  ({
    id: overrides.name ?? "id",
    name: "Model",
    providerType: "openai",
    baseUrl: "https://api.openai.com/v1",
    modelId: "m",
    ...overrides,
  }) as Profile;

const ids = (profiles: Profile[]) => profiles.map((p) => p.id);

const memoryStorage = (initial: Record<string, string> = {}) => {
  const map = new Map(Object.entries(initial));
  const storage: SettingsAdapter = {
    get: vi.fn((key: string) => map.get(key) ?? null),
    set: vi.fn((key: string, value: string) => void map.set(key, value)),
    remove: vi.fn((key: string) => void map.delete(key)),
  };
  return { storage, map };
};

describe("sortProfiles", () => {
  it("puts the newest first and the undated last, ties by name", () => {
    const list = [
      profile({ id: "old", name: "B", createdAt: 1_000 }),
      profile({ id: "undated", name: "A" }),
      profile({ id: "zero", name: "A0", createdAt: 0 }),
      profile({ id: "new-b", name: "b", createdAt: 5_000 }),
      profile({ id: "new-a", name: "a", createdAt: 5_000 }),
    ];
    expect(ids(sortProfiles(list, "date-added", "en"))).toEqual([
      "new-a",
      "new-b",
      "old",
      "undated",
      "zero",
    ]);
  });

  it("treats a pre-epoch date, as a gateway model carries, as no date", () => {
    const list = [
      profile({ id: "gateway", name: "A", createdAt: -62_135_596_800_000 }),
      profile({ id: "dated", name: "Z", createdAt: 1_000 }),
    ];
    expect(ids(sortProfiles(list, "date-added", "en"))).toEqual([
      "dated",
      "gateway",
    ]);
  });

  it("sorts by name ignoring case and reading digits as numbers", () => {
    const list = [
      profile({ id: "gpt-41", name: "gpt-41" }),
      profile({ id: "Claude", name: "Claude" }),
      profile({ id: "gpt-5", name: "gpt-5" }),
      profile({ id: "anthropic", name: "anthropic" }),
    ];
    expect(ids(sortProfiles(list, "name", "en"))).toEqual([
      "anthropic",
      "Claude",
      "gpt-5",
      "gpt-41",
    ]);
  });

  it("groups by the provider the card shows, then by name", () => {
    const list = [
      profile({ id: "oa-z", name: "Z", providerType: "openai" }),
      profile({ id: "an", name: "M", providerType: "anthropic" }),
      profile({ id: "oa-a", name: "A", providerType: "openai" }),
    ];
    expect(ids(sortProfiles(list, "provider", "en"))).toEqual([
      "an",
      "oa-a",
      "oa-z",
    ]);
  });

  it("leaves the input untouched", () => {
    const list = [
      profile({ id: "a", name: "A", createdAt: 1 }),
      profile({ id: "b", name: "B", createdAt: 2 }),
    ];
    sortProfiles(list, "date-added", "en");
    expect(ids(list)).toEqual(["a", "b"]);
  });

  it("falls back to the default collation for a locale the runtime rejects", () => {
    const list = [profile({ id: "b", name: "B" }), profile({ id: "a", name: "A" })];
    expect(ids(sortProfiles(list, "name", "not a locale!"))).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("getProfileProviderLabel", () => {
  it("names a cloud provider by its host", () => {
    expect(
      getProfileProviderLabel(
        profile({ isCloudProvider: true, baseUrl: "https://portal.example.com/ai" })
      )
    ).toBe("portal.example.com");
  });

  it("keeps a cloud provider's URL as is when it does not parse", () => {
    expect(
      getProfileProviderLabel(
        profile({ isCloudProvider: true, baseUrl: "not a url" })
      )
    ).toBe("not a url");
  });
});

describe("readModelsSort / writeModelsSort", () => {
  it("reads the default without a config or a kept value", () => {
    expect(readModelsSort()).toBe(DEFAULT_MODELS_SORT);
    expect(readModelsSort({ storage: memoryStorage().storage })).toBe(
      DEFAULT_MODELS_SORT
    );
  });

  it("round-trips an order, per scope", () => {
    const { storage, map } = memoryStorage();
    writeModelsSort({ storage, scope: "user-1" }, "provider");
    expect(map.get("ai-chat.models-sort.user-1")).toBe("provider");
    expect(readModelsSort({ storage, scope: "user-1" })).toBe("provider");
    expect(readModelsSort({ storage, scope: "user-2" })).toBe(
      DEFAULT_MODELS_SORT
    );
    writeModelsSort({ storage }, "name");
    expect(map.get("ai-chat.models-sort")).toBe("name");
  });

  it("ignores a kept value that is not an order", () => {
    const { storage } = memoryStorage({ "ai-chat.models-sort": "size" });
    expect(readModelsSort({ storage })).toBe(DEFAULT_MODELS_SORT);
  });

  it("survives a storage that throws", () => {
    const storage: SettingsAdapter = {
      get: () => {
        throw new Error("blocked");
      },
      set: () => {
        throw new Error("blocked");
      },
      remove: () => undefined,
    };
    expect(readModelsSort({ storage })).toBe(DEFAULT_MODELS_SORT);
    expect(() => writeModelsSort({ storage }, "name")).not.toThrow();
  });
});
