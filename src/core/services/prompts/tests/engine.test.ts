import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prompt, PromptFolder } from "../../../types";
import type { StorageAdapter } from "../../../storage";
import { PromptsEngine } from "../engine";
import type { PromptBundle } from "../types";

let uuidCount = 0;
function nextUuid(): `${string}-${string}-${string}-${string}-${string}` {
  uuidCount += 1;
  return `00000000-0000-0000-0000-${String(uuidCount).padStart(12, "0")}` as `${string}-${string}-${string}-${string}-${string}`;
}

function makeStorage(
  seed: {
    prompts?: Prompt[];
    folders?: PromptFolder[];
  } = {}
) {
  let prompts: Prompt[] = [...(seed.prompts ?? [])];
  let folders: PromptFolder[] = [...(seed.folders ?? [])];

  const storage = {
    prompts: {
      create: vi.fn(
        async (
          input: Omit<Prompt, "id" | "createdAt" | "updatedAt">
        ): Promise<Prompt> => {
          const now = Date.now();
          const p: Prompt = {
            ...input,
            id: crypto.randomUUID(),
            createdAt: now,
            updatedAt: now,
          };
          prompts.push(p);
          return p;
        }
      ),
      createMany: vi.fn(
        async (
          inputs: Omit<Prompt, "id" | "createdAt" | "updatedAt">[]
        ): Promise<Prompt[]> => {
          const now = Date.now();
          const persisted: Prompt[] = inputs.map((input) => ({
            ...input,
            id: crypto.randomUUID(),
            createdAt: now,
            updatedAt: now,
          }));
          prompts = [...prompts, ...persisted];
          return persisted;
        }
      ),
      readById: vi.fn(
        async (id: string) => prompts.find((p) => p.id === id) ?? null
      ),
      readAll: vi.fn(async () => [...prompts]),
      readByFolderId: vi.fn(async (folderId: string | null) =>
        prompts.filter((p) => (p.folderId ?? null) === folderId)
      ),
      update: vi.fn(
        async (
          id: string,
          updates: { name?: string; text?: string; folderId?: string | null }
        ) => {
          const i = prompts.findIndex((p) => p.id === id);
          if (i < 0) return;
          prompts[i] = {
            ...prompts[i],
            ...updates,
            folderId:
              updates.folderId === null
                ? undefined
                : (updates.folderId ?? prompts[i].folderId),
            updatedAt: Date.now(),
          };
        }
      ),
      delete: vi.fn(async (id: string) => {
        prompts = prompts.filter((p) => p.id !== id);
      }),
      deleteByFolder: vi.fn(async (folderId: string) => {
        prompts = prompts.filter((p) => p.folderId !== folderId);
      }),
    },
    promptFolders: {
      create: vi.fn(
        async (
          input: Omit<PromptFolder, "id" | "createdAt" | "updatedAt">
        ): Promise<PromptFolder> => {
          const now = Date.now();
          const f: PromptFolder = {
            ...input,
            id: crypto.randomUUID(),
            createdAt: now,
            updatedAt: now,
          };
          folders.push(f);
          return f;
        }
      ),
      createMany: vi.fn(
        async (
          inputs: Omit<PromptFolder, "id" | "createdAt" | "updatedAt">[]
        ): Promise<PromptFolder[]> => {
          const now = Date.now();
          const persisted: PromptFolder[] = inputs.map((input) => ({
            ...input,
            id: crypto.randomUUID(),
            createdAt: now,
            updatedAt: now,
          }));
          folders = [...folders, ...persisted];
          return persisted;
        }
      ),
      readById: vi.fn(
        async (id: string) => folders.find((f) => f.id === id) ?? null
      ),
      readAll: vi.fn(async () => [...folders]),
      update: vi.fn(async (id: string, name: string) => {
        const f = folders.find((f) => f.id === id);
        if (f) f.name = name;
      }),
      delete: vi.fn(async (id: string) => {
        folders = folders.filter((f) => f.id !== id);
        prompts = prompts.filter((p) => p.folderId !== id);
      }),
    },
  } as unknown as StorageAdapter;

  return {
    storage,
    snapshot: () => ({ prompts: [...prompts], folders: [...folders] }),
    setPrompts: (p: Prompt[]) => {
      prompts = p;
    },
  };
}

beforeEach(() => {
  uuidCount = 0;
  vi.spyOn(crypto, "randomUUID").mockImplementation(nextUuid);
  vi.spyOn(Date, "now").mockReturnValue(1000);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PromptsEngine.create", () => {
  it("rejects bad folder reference", async () => {
    const { storage } = makeStorage();
    const engine = new PromptsEngine({ storage });
    const result = await engine.create({
      name: "X",
      text: "T",
      folderId: "missing",
    });
    expect(result.success).toBe(false);
  });

  it("rejects duplicate name in same folder scope", async () => {
    const existing: Prompt = {
      id: "p1",
      name: "X",
      text: "",
      createdAt: 1,
      updatedAt: 1,
    };
    const { storage } = makeStorage({ prompts: [existing] });
    const engine = new PromptsEngine({ storage });
    const result = await engine.create({ name: "X", text: "T" });
    expect(result.success).toBe(false);
  });

  it("persists the prompt with generated id and timestamps", async () => {
    const { storage, snapshot } = makeStorage();
    const engine = new PromptsEngine({ storage });
    const result = await engine.create({ name: "X", text: "T" });
    expect(result.success).toBe(true);
    if (!result.success) throw new Error();
    expect(result.prompt.id).toBeDefined();
    expect(result.prompt.createdAt).toBe(1000);
    expect(snapshot().prompts).toHaveLength(1);
  });

  it("treats null folderId as root", async () => {
    const { storage, snapshot } = makeStorage();
    const engine = new PromptsEngine({ storage });
    const r = await engine.create({ name: "X", text: "T", folderId: null });
    expect(r.success).toBe(true);
    expect(snapshot().prompts[0].folderId).toBeUndefined();
  });
});

describe("PromptsEngine.update", () => {
  const existing: Prompt = {
    id: "p1",
    name: "Old",
    text: "T",
    createdAt: 1,
    updatedAt: 1,
  };

  it("returns 'Prompt not found' when id missing", async () => {
    const { storage } = makeStorage();
    const engine = new PromptsEngine({ storage });
    const r = await engine.update("missing", { name: "X" });
    expect(r.success).toBe(false);
  });

  it("validates folder reference when changing folderId to non-null", async () => {
    const { storage } = makeStorage({ prompts: [existing] });
    const engine = new PromptsEngine({ storage });
    const r = await engine.update("p1", { folderId: "missing" });
    expect(r.success).toBe(false);
  });

  it("allows clearing folder via null", async () => {
    const { storage } = makeStorage({
      prompts: [{ ...existing, folderId: "f1" }],
      folders: [{ id: "f1", name: "F", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    const r = await engine.update("p1", { folderId: null });
    expect(r.success).toBe(true);
  });

  it("rejects new name colliding within target folder", async () => {
    const a: Prompt = {
      id: "a",
      name: "X",
      text: "",
      folderId: "f1",
      createdAt: 1,
      updatedAt: 1,
    };
    const b: Prompt = {
      id: "b",
      name: "Y",
      text: "",
      folderId: "f1",
      createdAt: 1,
      updatedAt: 1,
    };
    const { storage } = makeStorage({
      prompts: [a, b],
      folders: [{ id: "f1", name: "F", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    const r = await engine.update("b", { name: "X" });
    expect(r.success).toBe(false);
  });

  it("rejects a folderId-only change into a folder holding the same name (Bug 83122)", async () => {
    const inFolder: Prompt = {
      id: "a",
      name: "Autotest clash",
      text: "",
      folderId: "f1",
      createdAt: 1,
      updatedAt: 1,
    };
    const atRoot: Prompt = {
      id: "b",
      name: "Autotest clash",
      text: "",
      createdAt: 1,
      updatedAt: 1,
    };
    const { storage, snapshot } = makeStorage({
      prompts: [inFolder, atRoot],
      folders: [{ id: "f1", name: "F", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    const r = await engine.update("b", { folderId: "f1" });
    expect(r.success).toBe(false);
    if (r.success) throw new Error("unreachable");
    expect(r.error.message).toBe("Prompt name already exists in this folder");
    // The prompt stayed at root.
    expect(storage.prompts.update).not.toHaveBeenCalled();
    expect(snapshot().prompts.find((p) => p.id === "b")?.folderId).toBe(
      undefined
    );
  });

  it("allows a folderId-only change into a clean folder", async () => {
    const a: Prompt = {
      id: "a",
      name: "X",
      text: "",
      createdAt: 1,
      updatedAt: 1,
    };
    const { storage } = makeStorage({
      prompts: [a],
      folders: [{ id: "f1", name: "F", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    const r = await engine.update("a", { folderId: "f1" });
    expect(r.success).toBe(true);
  });

  it("returns the updated prompt on success", async () => {
    const { storage } = makeStorage({ prompts: [existing] });
    const engine = new PromptsEngine({ storage });
    const r = await engine.update("p1", { name: "New", text: "Updated" });
    expect(r.success).toBe(true);
    if (!r.success) throw new Error();
    expect(r.prompt.name).toBe("New");
    expect(r.prompt.text).toBe("Updated");
  });

  it("throws when prompt disappears mid-update", async () => {
    const seedStorage = makeStorage({ prompts: [existing] });
    const { storage } = seedStorage;
    storage.prompts.update = vi.fn(async () => {
      seedStorage.setPrompts([]);
    });
    const engine = new PromptsEngine({ storage });
    await expect(engine.update("p1", { name: "Whatever" })).rejects.toThrow(
      /disappeared/
    );
  });
});

describe("PromptsEngine.move", () => {
  it("delegates to update with the new folderId", async () => {
    const existing: Prompt = {
      id: "p1",
      name: "X",
      text: "",
      createdAt: 1,
      updatedAt: 1,
    };
    const { storage } = makeStorage({
      prompts: [existing],
      folders: [{ id: "f1", name: "F", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    const r = await engine.move("p1", "f1");
    expect(r.success).toBe(true);
  });

  it("rejects moving into a folder that already holds the name (Bug 83122)", async () => {
    const inFolder: Prompt = {
      id: "a",
      name: "Autotest clash",
      text: "",
      folderId: "f1",
      createdAt: 1,
      updatedAt: 1,
    };
    const atRoot: Prompt = {
      id: "b",
      name: "autotest CLASH",
      text: "",
      createdAt: 1,
      updatedAt: 1,
    };
    const { storage } = makeStorage({
      prompts: [inFolder, atRoot],
      folders: [{ id: "f1", name: "F", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    const r = await engine.move("b", "f1");
    expect(r.success).toBe(false);
    if (r.success) throw new Error("unreachable");
    expect(r.error.message).toBe("Prompt name already exists in this folder");
    expect(storage.prompts.update).not.toHaveBeenCalled();
  });

  it("allows moving a prompt to the root when the root is clean", async () => {
    const inFolder: Prompt = {
      id: "a",
      name: "X",
      text: "",
      folderId: "f1",
      createdAt: 1,
      updatedAt: 1,
    };
    const { storage } = makeStorage({
      prompts: [inFolder],
      folders: [{ id: "f1", name: "F", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    const r = await engine.move("a", null);
    expect(r.success).toBe(true);
  });
});

describe("PromptsEngine.delete + list", () => {
  it("deletes by id", async () => {
    const { storage } = makeStorage({
      prompts: [{ id: "p1", name: "X", text: "", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    await engine.delete("p1");
    expect(storage.prompts.delete).toHaveBeenCalledWith("p1");
  });

  it("list() with no arg returns all", async () => {
    const { storage } = makeStorage({
      prompts: [{ id: "a", name: "A", text: "", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    expect(await engine.list()).toHaveLength(1);
  });

  it("list(folderId) scopes the read", async () => {
    const { storage } = makeStorage({
      prompts: [
        { id: "a", name: "A", text: "", createdAt: 1, updatedAt: 1 },
        {
          id: "b",
          name: "B",
          text: "",
          folderId: "f1",
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    const engine = new PromptsEngine({ storage });
    expect(await engine.list(null)).toHaveLength(1);
    expect(await engine.list("f1")).toHaveLength(1);
  });
});

describe("PromptsEngine folder CRUD", () => {
  it("createFolder validates name and persists", async () => {
    const { storage, snapshot } = makeStorage();
    const engine = new PromptsEngine({ storage });
    const bad = await engine.createFolder("");
    expect(bad.success).toBe(false);
    const ok = await engine.createFolder("F");
    expect(ok.success).toBe(true);
    expect(snapshot().folders).toHaveLength(1);
  });

  it("renameFolder rejects missing ids", async () => {
    const { storage } = makeStorage();
    const engine = new PromptsEngine({ storage });
    const r = await engine.renameFolder("missing", "X");
    expect(r.success).toBe(false);
  });

  it("renameFolder rejects duplicate names", async () => {
    const { storage } = makeStorage({
      folders: [
        { id: "a", name: "A", createdAt: 1, updatedAt: 1 },
        { id: "b", name: "B", createdAt: 1, updatedAt: 1 },
      ],
    });
    const engine = new PromptsEngine({ storage });
    const r = await engine.renameFolder("b", "A");
    expect(r.success).toBe(false);
  });

  it("renameFolder persists when valid and returns the updated folder", async () => {
    const { storage } = makeStorage({
      folders: [{ id: "a", name: "A", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    const r = await engine.renameFolder("a", "Renamed");
    expect(r.success).toBe(true);
    if (!r.success) throw new Error();
    expect(r.folder.name).toBe("Renamed");
  });

  it("renameFolder throws when folder disappears mid-rename", async () => {
    const { storage } = makeStorage({
      folders: [{ id: "a", name: "A", createdAt: 1, updatedAt: 1 }],
    });
    storage.promptFolders.readById = vi.fn(async () => null);
    const engine = new PromptsEngine({ storage });
    await expect(engine.renameFolder("a", "X")).rejects.toThrow(/disappeared/);
  });

  it("deleteFolder + listFolders pass through", async () => {
    const { storage } = makeStorage({
      folders: [{ id: "a", name: "A", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    expect(await engine.listFolders()).toHaveLength(1);
    await engine.deleteFolder("a");
    expect(storage.promptFolders.delete).toHaveBeenCalledWith("a");
  });
});

describe("PromptsEngine import / export", () => {
  it("exports both folders and prompts", async () => {
    const { storage } = makeStorage({
      prompts: [{ id: "p1", name: "X", text: "T", createdAt: 1, updatedAt: 1 }],
      folders: [{ id: "f1", name: "F", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    const bundle = await engine.export();
    expect(bundle.version).toBe(1);
    expect(bundle.folders).toHaveLength(1);
    expect(bundle.prompts).toHaveLength(1);
  });

  it("rejects unsupported bundle version", async () => {
    const { storage } = makeStorage();
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle({
      version: 2 as unknown as 1,
      folders: [],
      prompts: [],
    });
    expect(result.success).toBe(false);
  });

  it("rejects bundle with dangling prompt.folderId references", async () => {
    const bundle: PromptBundle = {
      version: 1,
      folders: [],
      prompts: [
        {
          id: "p1",
          name: "X",
          text: "",
          folderId: "missing",
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    };
    const { storage } = makeStorage();
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle(bundle);
    expect(result.success).toBe(false);
    if (result.success) throw new Error();
    expect(result.errors[0].kind).toBe("prompt");
  });

  it("replace mode wipes existing data and writes the bundle", async () => {
    const { storage, snapshot } = makeStorage({
      prompts: [
        { id: "p-old", name: "Old", text: "", createdAt: 1, updatedAt: 1 },
      ],
      folders: [{ id: "f-old", name: "OldF", createdAt: 1, updatedAt: 1 }],
    });
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle({
      version: 1,
      folders: [{ id: "f-new", name: "NewF", createdAt: 1, updatedAt: 1 }],
      prompts: [
        {
          id: "p-new",
          name: "New",
          text: "body",
          folderId: "f-new",
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    expect(result.success).toBe(true);
    if (!result.success) throw new Error();
    expect(result.imported).toEqual({ folders: 1, prompts: 1 });
    const snap = snapshot();
    expect(snap.folders.map((f) => f.name)).toEqual(["NewF"]);
    expect(snap.prompts.map((p) => p.name)).toEqual(["New"]);
    // Old entries gone
    expect(snap.folders.some((f) => f.name === "OldF")).toBe(false);
    expect(snap.prompts.some((p) => p.name === "Old")).toBe(false);
  });

  it("replace mode remaps prompt.folderId to storage-assigned folder ids", async () => {
    const { storage, snapshot } = makeStorage();
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle({
      version: 1,
      folders: [
        { id: "bundle-f1", name: "F1", createdAt: 1, updatedAt: 1 },
        { id: "bundle-f2", name: "F2", createdAt: 1, updatedAt: 1 },
      ],
      prompts: [
        {
          id: "bundle-p1",
          name: "P1",
          text: "T1",
          folderId: "bundle-f1",
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: "bundle-p2",
          name: "P2",
          text: "T2",
          folderId: "bundle-f2",
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    expect(result.success).toBe(true);
    const snap = snapshot();
    const f1 = snap.folders.find((f) => f.name === "F1");
    const f2 = snap.folders.find((f) => f.name === "F2");
    const p1 = snap.prompts.find((p) => p.name === "P1");
    const p2 = snap.prompts.find((p) => p.name === "P2");
    expect(f1).toBeDefined();
    expect(f2).toBeDefined();
    // Prompt folderId points at the freshly-minted folder ids, not the
    // bundle ones.
    expect(p1?.folderId).toBe(f1!.id);
    expect(p2?.folderId).toBe(f2!.id);
    expect(p1?.folderId).not.toBe("bundle-f1");
  });

  it("replace mode handles empty bundle without calling createMany", async () => {
    const { storage } = makeStorage({
      prompts: [
        { id: "p-old", name: "Old", text: "", createdAt: 1, updatedAt: 1 },
      ],
    });
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle({
      version: 1,
      folders: [],
      prompts: [],
    });
    expect(result.success).toBe(true);
    expect(storage.prompts.createMany).not.toHaveBeenCalled();
  });

  it("merge mode reuses folders by name and adds new prompts", async () => {
    const existingFolder: PromptFolder = {
      id: "f1",
      name: "Existing",
      createdAt: 1,
      updatedAt: 1,
    };
    const { storage, snapshot } = makeStorage({
      folders: [existingFolder],
    });
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle(
      {
        version: 1,
        folders: [
          // Same name (different case) → matches existing folder, no insert
          { id: "bundle-f1", name: "existing", createdAt: 1, updatedAt: 1 },
          // New name → fresh folder
          { id: "bundle-f2", name: "Brand New", createdAt: 1, updatedAt: 1 },
        ],
        prompts: [
          {
            id: "bundle-p1",
            name: "Inside",
            text: "A",
            folderId: "bundle-f1",
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: "bundle-p2",
            name: "Other",
            text: "T",
            folderId: "bundle-f2",
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      { mode: "merge" }
    );
    expect(result.success).toBe(true);

    const snap = snapshot();
    // Folder "Existing" not duplicated (case-insensitive match).
    expect(
      snap.folders.filter((f) => f.name.toLowerCase() === "existing")
    ).toHaveLength(1);
    const brandNew = snap.folders.find((f) => f.name === "Brand New");
    expect(brandNew).toBeDefined();

    // Prompt remapped into the pre-existing folder's real id.
    const inside = snap.prompts.find((p) => p.name === "Inside");
    expect(inside?.folderId).toBe("f1");
    // New prompt created under the freshly-minted folder id.
    const other = snap.prompts.find((p) => p.name === "Other");
    expect(other?.folderId).toBe(brandNew!.id);
  });

  it("merge mode rejects a bundle colliding with an existing prompt and writes nothing (Bug 83130)", async () => {
    const existing: Prompt = {
      id: "p1",
      name: "Autotest collision",
      text: "Existing body",
      createdAt: 1,
      updatedAt: 1,
    };
    const { storage, snapshot } = makeStorage({ prompts: [existing] });
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle(
      {
        version: 1,
        folders: [
          { id: "bundle-f1", name: "Fresh folder", createdAt: 1, updatedAt: 1 },
        ],
        prompts: [
          // Case differs — the uniqueness rule is case-insensitive.
          {
            id: "bundle-p1",
            name: "AUTOTEST Collision",
            text: "Bundle body",
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: "bundle-p2",
            name: "Autotest fresh",
            text: "Fresh body",
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      { mode: "merge" }
    );
    expect(result.success).toBe(false);
    if (result.success) throw new Error("unreachable");
    expect(result.errors).toEqual([
      {
        kind: "prompt",
        ref: "AUTOTEST Collision",
        error: {
          field: "name",
          message: "Prompt name already exists in this folder",
          code: "conflict",
        },
      },
    ]);

    // All-or-nothing: nothing was written, existing prompt untouched.
    expect(storage.prompts.createMany).not.toHaveBeenCalled();
    expect(storage.prompts.update).not.toHaveBeenCalled();
    expect(storage.promptFolders.createMany).not.toHaveBeenCalled();
    const snap = snapshot();
    expect(snap.prompts).toEqual([existing]);
    expect(snap.folders).toHaveLength(0);
  });

  it("merge mode rejects intra-bundle duplicate names in the same folder", async () => {
    const { storage } = makeStorage();
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle(
      {
        version: 1,
        folders: [
          { id: "bundle-f1", name: "New folder", createdAt: 1, updatedAt: 1 },
        ],
        prompts: [
          {
            id: "bundle-p1",
            name: "Twin",
            text: "A",
            folderId: "bundle-f1",
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: "bundle-p2",
            name: "twin",
            text: "B",
            folderId: "bundle-f1",
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      { mode: "merge" }
    );
    expect(result.success).toBe(false);
    if (result.success) throw new Error("unreachable");
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].ref).toBe("twin");
    expect(storage.prompts.createMany).not.toHaveBeenCalled();
    expect(storage.promptFolders.createMany).not.toHaveBeenCalled();
  });

  it("merge mode allows the same name in different folders", async () => {
    const existing: Prompt = {
      id: "p1",
      name: "Shared",
      text: "",
      createdAt: 1,
      updatedAt: 1,
    };
    const { storage, snapshot } = makeStorage({ prompts: [existing] });
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle(
      {
        version: 1,
        folders: [
          { id: "bundle-f1", name: "Folder", createdAt: 1, updatedAt: 1 },
        ],
        // Same name as the root prompt, but scoped to a folder → ok.
        prompts: [
          {
            id: "bundle-p1",
            name: "Shared",
            text: "scoped",
            folderId: "bundle-f1",
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      { mode: "merge" }
    );
    expect(result.success).toBe(true);
    expect(snapshot().prompts).toHaveLength(2);
  });

  // ---------------------------------------------------------------------------
  // Pre-write validation shared by both modes (Bugs 84421 / 84422 / 84424 / 84425)
  // ---------------------------------------------------------------------------

  const seededLibrary = () => {
    const folder: PromptFolder = {
      id: "f-seed",
      name: "Seed folder",
      createdAt: 1,
      updatedAt: 1,
    };
    const prompts: Prompt[] = [
      {
        id: "p-root",
        name: "Root prompt",
        text: "root body",
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "p-in",
        name: "Folder prompt",
        text: "folder body",
        folderId: "f-seed",
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    return { folders: [folder], prompts };
  };

  const expectNoWrites = (storage: StorageAdapter) => {
    expect(storage.prompts.createMany).not.toHaveBeenCalled();
    expect(storage.prompts.create).not.toHaveBeenCalled();
    expect(storage.prompts.update).not.toHaveBeenCalled();
    expect(storage.prompts.delete).not.toHaveBeenCalled();
    expect(storage.promptFolders.createMany).not.toHaveBeenCalled();
    expect(storage.promptFolders.create).not.toHaveBeenCalled();
    expect(storage.promptFolders.delete).not.toHaveBeenCalled();
  };

  it("merge mode writes nothing when a later prompt has an empty name (Bug 84421)", async () => {
    const seed = seededLibrary();
    const { storage, snapshot } = makeStorage(seed);
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle(
      {
        version: 1,
        folders: [],
        prompts: [
          { id: "a", name: "Valid one", text: "t", createdAt: 1, updatedAt: 1 },
          { id: "b", name: "", text: "t", createdAt: 1, updatedAt: 1 },
        ],
      },
      { mode: "merge" }
    );
    expect(result.success).toBe(false);
    if (result.success) throw new Error("unreachable");
    expect(result.errors).toEqual([
      {
        kind: "prompt",
        ref: "b",
        error: { field: "name", message: "Name is required", code: "required" },
      },
    ]);
    expectNoWrites(storage);
    expect(snapshot()).toEqual(seed);
  });

  it("merge mode writes nothing when a later prompt has an empty text (Bug 84421)", async () => {
    const seed = seededLibrary();
    const { storage, snapshot } = makeStorage(seed);
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle(
      {
        version: 1,
        folders: [],
        prompts: [
          { id: "a", name: "Valid one", text: "t", createdAt: 1, updatedAt: 1 },
          {
            id: "b",
            name: "Empty body",
            text: "  ",
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      { mode: "merge" }
    );
    expect(result.success).toBe(false);
    if (result.success) throw new Error("unreachable");
    expect(result.errors).toEqual([
      {
        kind: "prompt",
        ref: "Empty body",
        error: { field: "text", message: "Text is required", code: "required" },
      },
    ]);
    expectNoWrites(storage);
    expect(snapshot()).toEqual(seed);
  });

  it.each([
    ["empty name", { id: "a", name: "", text: "t" }],
    ["empty text", { id: "a", name: "Autotest", text: "" }],
  ])(
    "replace mode keeps the library intact for a bundle with an %s (Bug 84422)",
    async (_label, bad) => {
      const seed = seededLibrary();
      const { storage, snapshot } = makeStorage(seed);
      const engine = new PromptsEngine({ storage });
      const result = await engine.importBundle(
        {
          version: 1,
          folders: [],
          prompts: [{ ...bad, createdAt: 1, updatedAt: 1 }],
        },
        { mode: "replace" }
      );
      expect(result.success).toBe(false);
      expectNoWrites(storage);
      expect(snapshot()).toEqual(seed);
    }
  );

  it("replace mode keeps the library intact when a valid entry precedes an invalid one (Bug 84422)", async () => {
    const seed = seededLibrary();
    const { storage, snapshot } = makeStorage(seed);
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle(
      {
        version: 1,
        folders: [
          { id: "f", name: "Bundle folder", createdAt: 1, updatedAt: 1 },
        ],
        prompts: [
          {
            id: "a",
            name: "Valid",
            text: "t",
            folderId: "f",
            createdAt: 1,
            updatedAt: 1,
          },
          { id: "b", name: "", text: "t", createdAt: 1, updatedAt: 1 },
        ],
      },
      { mode: "replace" }
    );
    expect(result.success).toBe(false);
    expectNoWrites(storage);
    expect(snapshot()).toEqual(seed);
  });

  it("replace mode restores the previous library when the storage rejects the new prompts (Bug 84422)", async () => {
    const seed = seededLibrary();
    const { storage, snapshot } = makeStorage(seed);
    const engine = new PromptsEngine({ storage });
    // A server-side rule the engine cannot pre-validate. Only the
    // first prompt write fails; the restore's own write must succeed.
    vi.mocked(storage.prompts.createMany).mockRejectedValueOnce(
      new Error("400 Bad Request")
    );

    await expect(
      engine.importBundle(
        {
          version: 1,
          folders: [
            { id: "f", name: "Bundle folder", createdAt: 1, updatedAt: 1 },
          ],
          prompts: [
            {
              id: "a",
              name: "Bundle prompt",
              text: "t",
              folderId: "f",
              createdAt: 1,
              updatedAt: 1,
            },
          ],
        },
        { mode: "replace" }
      )
    ).rejects.toThrow("400 Bad Request");

    const snap = snapshot();
    // Ids are re-minted by the storage, so compare by content.
    expect(snap.folders.map((f) => f.name)).toEqual(["Seed folder"]);
    const restoredFolder = snap.folders[0];
    expect(
      snap.prompts.map((p) => [p.name, p.text, p.folderId ?? null])
    ).toEqual([
      ["Root prompt", "root body", null],
      ["Folder prompt", "folder body", restoredFolder.id],
    ]);
    // The half-written bundle folder is gone too.
    expect(snap.folders.some((f) => f.name === "Bundle folder")).toBe(false);
  });

  it("replace mode rejects intra-bundle duplicate prompt names in the same folder (Bug 84424)", async () => {
    const seed = seededLibrary();
    const { storage, snapshot } = makeStorage(seed);
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle(
      {
        version: 1,
        folders: [],
        prompts: [
          {
            id: "a",
            name: "Autotest twin",
            text: "first",
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: "b",
            name: "AUTOTEST TWIN",
            text: "second",
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      { mode: "replace" }
    );
    expect(result.success).toBe(false);
    if (result.success) throw new Error("unreachable");
    expect(result.errors).toEqual([
      {
        kind: "prompt",
        ref: "AUTOTEST TWIN",
        error: {
          field: "name",
          message: "Prompt name already exists in this folder",
          code: "conflict",
        },
      },
    ]);
    expectNoWrites(storage);
    expect(snapshot()).toEqual(seed);
  });

  it("replace mode still allows the same prompt name in different bundle folders", async () => {
    const { storage, snapshot } = makeStorage();
    const engine = new PromptsEngine({ storage });
    const result = await engine.importBundle(
      {
        version: 1,
        folders: [
          { id: "f1", name: "One", createdAt: 1, updatedAt: 1 },
          { id: "f2", name: "Two", createdAt: 1, updatedAt: 1 },
        ],
        prompts: [
          {
            id: "a",
            name: "Same",
            text: "x",
            folderId: "f1",
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: "b",
            name: "Same",
            text: "y",
            folderId: "f2",
            createdAt: 1,
            updatedAt: 1,
          },
          { id: "c", name: "Same", text: "z", createdAt: 1, updatedAt: 1 },
        ],
      },
      { mode: "replace" }
    );
    expect(result.success).toBe(true);
    expect(snapshot().prompts).toHaveLength(3);
  });

  it.each(["merge", "replace"] as const)(
    "%s mode rejects two new bundle folders with the same name (Bug 84425)",
    async (mode) => {
      const seed = seededLibrary();
      const { storage, snapshot } = makeStorage(seed);
      const engine = new PromptsEngine({ storage });
      const result = await engine.importBundle(
        {
          version: 1,
          folders: [
            { id: "a", name: "Autotest twin", createdAt: 1, updatedAt: 1 },
            { id: "b", name: "autotest TWIN", createdAt: 1, updatedAt: 1 },
          ],
          prompts: [],
        },
        { mode }
      );
      expect(result.success).toBe(false);
      if (result.success) throw new Error("unreachable");
      expect(result.errors).toEqual([
        {
          kind: "folder",
          ref: "autotest TWIN",
          error: {
            field: "name",
            message: "Folder name already exists",
            code: "conflict",
          },
        },
      ]);
      expectNoWrites(storage);
      expect(snapshot()).toEqual(seed);
    }
  );

  it("rejects a bundle folder with an empty name in both modes", async () => {
    for (const mode of ["merge", "replace"] as const) {
      const { storage } = makeStorage();
      const engine = new PromptsEngine({ storage });
      const result = await engine.importBundle(
        {
          version: 1,
          folders: [{ id: "a", name: "   ", createdAt: 1, updatedAt: 1 }],
          prompts: [],
        },
        { mode }
      );
      expect(result.success).toBe(false);
      if (result.success) throw new Error("unreachable");
      expect(result.errors).toEqual([
        {
          kind: "folder",
          ref: "a",
          error: {
            field: "name",
            message: "Name is required",
            code: "required",
          },
        },
      ]);
      expectNoWrites(storage);
    }
  });
});
