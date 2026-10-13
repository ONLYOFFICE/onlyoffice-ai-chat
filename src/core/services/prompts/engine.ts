import logger from "../../../shared/logger";
import type { Prompt, PromptFolder } from "../../types";
import type {
  CreatePromptInput,
  FolderMutationResult,
  ImportError,
  ImportMode,
  ImportResult,
  PromptBundle,
  PromptMutationResult,
  PromptsEngineDeps,
} from "./types";
import {
  validateFolderName,
  validateFolderReference,
  validatePromptName,
  validatePromptText,
} from "./validation";

/**
 * Prompt and prompt-folder lifecycle orchestrator. Wraps
 * `storage.prompts` + `storage.promptFolders` with the rules that
 * plain CRUD can't express:
 *
 * - **Folder name uniqueness** (case-insensitive, global — no
 *   nesting).
 * - **Prompt name uniqueness within folder scope** (case-insensitive).
 *   The same name can exist in multiple folders.
 * - **Folder-reference integrity** — `prompt.folderId` must point at
 *   an existing folder (or be `null`/`undefined` for root).
 * - **Atomic move** between folders with a re-validation of the
 *   target scope.
 * - **Versioned import / export** — `PromptBundle` round-trips the
 *   full library, with `merge` (idempotent upsert) and `replace`
 *   (wipe-and-rewrite) modes.
 */
export class PromptsEngine {
  private readonly deps: PromptsEngineDeps;

  constructor(deps: PromptsEngineDeps) {
    this.deps = deps;
  }

  // ---------------------------------------------------------------------------
  // Prompts
  // ---------------------------------------------------------------------------

  /**
   * Persist a new prompt. Validates name (non-empty + unique in
   * folder scope) and `folderId` reference. Returns the persisted
   * prompt or a field-scoped error.
   */
  async create(input: CreatePromptInput): Promise<PromptMutationResult> {
    const folders = await this.deps.storage.promptFolders.readAll();
    const refError = validateFolderReference(folders, input.folderId);
    if (refError) return { success: false, error: refError };

    const existing = await this.deps.storage.prompts.readAll();
    const nameError = validatePromptName(existing, input.name, input.folderId);
    if (nameError) return { success: false, error: nameError };

    const textError = validatePromptText(input.text);
    if (textError) return { success: false, error: textError };

    const prompt = await this.deps.storage.prompts.create({
      name: input.name,
      text: input.text,
      folderId: input.folderId ?? undefined,
    });
    return { success: true, prompt };
  }

  /**
   * Partially update a prompt. Re-validates name and folder
   * reference if either is changing. Returns the updated prompt.
   */
  async update(
    id: string,
    updates: { name?: string; text?: string; folderId?: string | null }
  ): Promise<PromptMutationResult> {
    const current = await this.deps.storage.prompts.readById(id);
    if (!current) {
      return {
        success: false,
        error: {
          field: "name",
          message: `Prompt not found: ${id}`,
          code: "not_found",
        },
      };
    }

    const nextFolderId =
      updates.folderId === undefined ? current.folderId : updates.folderId;

    if (updates.folderId !== undefined && updates.folderId !== null) {
      const folders = await this.deps.storage.promptFolders.readAll();
      const refError = validateFolderReference(folders, updates.folderId);
      if (refError) return { success: false, error: refError };
    }

    // Re-validate whenever the name OR the folder changes — a move
    // into a folder that already holds a prompt with this name is as
    // much a collision as a rename (Bug 83122).
    if (updates.name !== undefined || updates.folderId !== undefined) {
      const nextName = updates.name ?? current.name;
      const all = await this.deps.storage.prompts.readAll();
      const nameError = validatePromptName(all, nextName, nextFolderId, id);
      if (nameError) return { success: false, error: nameError };
    }

    if (updates.text !== undefined) {
      const textError = validatePromptText(updates.text);
      if (textError) return { success: false, error: textError };
    }

    await this.deps.storage.prompts.update(id, updates);
    const updated = await this.deps.storage.prompts.readById(id);
    if (!updated) {
      throw new Error(`Prompt disappeared mid-update: ${id}`);
    }
    return { success: true, prompt: updated };
  }

  /**
   * Move a prompt to a different folder (or to the root with
   * `folderId === null`). Re-validates the name in the target scope
   * — moving a prompt named "Summarize" into a folder that already
   * has one fails.
   */
  async move(
    id: string,
    folderId: string | null
  ): Promise<PromptMutationResult> {
    return this.update(id, { folderId });
  }

  /** Delete a prompt. No-op if it does not exist. */
  async delete(id: string): Promise<void> {
    await this.deps.storage.prompts.delete(id);
  }

  /**
   * List prompts. Pass `folderId` to scope to a folder; pass `null`
   * for root-level only; omit to list every prompt sorted by
   * `createdAt` desc.
   */
  async list(folderId?: string | null): Promise<Prompt[]> {
    if (folderId === undefined) return this.deps.storage.prompts.readAll();
    return this.deps.storage.prompts.readByFolderId(folderId);
  }

  // ---------------------------------------------------------------------------
  // Folders
  // ---------------------------------------------------------------------------

  /** Create a new folder. Validates name (non-empty + globally unique). */
  async createFolder(name: string): Promise<FolderMutationResult> {
    const existing = await this.deps.storage.promptFolders.readAll();
    const error = validateFolderName(existing, name);
    if (error) return { success: false, error };

    const folder = await this.deps.storage.promptFolders.create({ name });
    return { success: true, folder };
  }

  /** Rename a folder. Validates the new name against existing folders. */
  async renameFolder(id: string, name: string): Promise<FolderMutationResult> {
    const existing = await this.deps.storage.promptFolders.readAll();
    if (!existing.some((f) => f.id === id)) {
      return {
        success: false,
        error: {
          field: "name",
          message: `Folder not found: ${id}`,
          code: "not_found",
        },
      };
    }

    const error = validateFolderName(existing, name, id);
    if (error) return { success: false, error };

    await this.deps.storage.promptFolders.update(id, name);
    const updated = await this.deps.storage.promptFolders.readById(id);
    if (!updated) {
      throw new Error(`Folder disappeared mid-rename: ${id}`);
    }
    return { success: true, folder: updated };
  }

  /**
   * Delete a folder. The cascade to prompts inside the folder is
   * provided by `storage.promptFolders.delete` (per the storage
   * contract).
   */
  async deleteFolder(id: string): Promise<void> {
    await this.deps.storage.promptFolders.delete(id);
  }

  /** List folders sorted by `createdAt` desc. Direct passthrough. */
  async listFolders(): Promise<PromptFolder[]> {
    return this.deps.storage.promptFolders.readAll();
  }

  /** Retrieve a single prompt by id, or `null` if it does not exist. */
  async getById(id: string): Promise<Prompt | null> {
    return this.deps.storage.prompts.readById(id);
  }

  /** Retrieve a single folder by id, or `null` if it does not exist. */
  async getFolderById(id: string): Promise<PromptFolder | null> {
    return this.deps.storage.promptFolders.readById(id);
  }

  // ---------------------------------------------------------------------------
  // Import / export
  // ---------------------------------------------------------------------------

  /** Build a self-contained, versioned bundle of every saved prompt and folder. */
  async export(): Promise<PromptBundle> {
    const [folders, prompts] = await Promise.all([
      this.deps.storage.promptFolders.readAll(),
      this.deps.storage.prompts.readAll(),
    ]);
    return { version: 1, folders, prompts };
  }

  /**
   * Restore a {@link PromptBundle}. Two modes:
   *
   * - `replace` (default): wipe the existing prompts and folders,
   *   then write the bundle. All-or-nothing.
   * - `merge`: keep existing data and ADD entries from the bundle.
   *   Folders are matched by name (case-insensitive) and reused;
   *   prompts must be new — a bundle prompt whose name collides with
   *   an existing prompt in the same target folder (or with another
   *   prompt in the bundle itself) fails the whole import with a
   *   per-entry error report and nothing is written (Bug 83130).
   *
   * Both modes run the same pre-write validation pass first —
   * folder references, the per-entry rules `create` / `createFolder`
   * enforce (non-empty name, non-empty prompt text) and
   * case-insensitive uniqueness of folder names and of prompt names
   * per folder inside the bundle — so an invalid bundle is rejected
   * before any storage call (Bugs 84421, 84422, 84424, 84425).
   */
  async importBundle(
    bundle: PromptBundle,
    options?: { mode?: ImportMode }
  ): Promise<ImportResult> {
    const mode: ImportMode = options?.mode ?? "replace";

    if (bundle.version !== 1) {
      return {
        success: false,
        errors: [
          {
            kind: "folder",
            ref: "<bundle>",
            error: {
              field: "name",
              message: `Unsupported bundle version: ${bundle.version}`,
              code: "invalid",
            },
          },
        ],
      };
    }

    const errors = [
      ...validateBundleReferences(bundle),
      ...validateBundleEntries(bundle),
    ];
    if (errors.length > 0) return { success: false, errors };

    if (mode === "replace") {
      await this.replaceAll(bundle);
    } else {
      const conflicts = await this.mergeBundle(bundle);
      if (conflicts.length > 0) return { success: false, errors: conflicts };
    }

    return {
      success: true,
      imported: {
        folders: bundle.folders.length,
        prompts: bundle.prompts.length,
      },
    };
  }

  /**
   * Wipe and re-write. Used by `importBundle({ mode: "replace" })`.
   *
   * The bundle has already passed {@link validateBundleEntries}, so a
   * malformed bundle never reaches the deletes (Bug 84422). A failure
   * the storage raises anyway (network, server-side rule the engine
   * does not know about) is handled by restoring the snapshot taken
   * before the wipe. Creating the new content BEFORE deleting the old
   * is not an option: the storage enforces folder-name uniqueness and
   * a replace bundle legitimately reuses the names of the folders it
   * replaces — the exported bundle re-imported over itself is the
   * canonical case — so the creates would collide with the rows they
   * are about to supersede. Delete-then-restore keeps a single write
   * order and the restore only ever runs on the failure path.
   */
  private async replaceAll(bundle: PromptBundle): Promise<void> {
    const [existingFolders, existingPrompts] = await Promise.all([
      this.deps.storage.promptFolders.readAll(),
      this.deps.storage.prompts.readAll(),
    ]);

    // Drop prompts first so the cascade triggered by folder.delete
    // has nothing to do; then drop folders.
    await Promise.all(
      existingPrompts.map((p) => this.deps.storage.prompts.delete(p.id))
    );
    await Promise.all(
      existingFolders.map((f) => this.deps.storage.promptFolders.delete(f.id))
    );

    // Folders minted so far — removed again if the prompt write fails,
    // so the restore does not collide with half-written bundle folders.
    let createdFolders: PromptFolder[] = [];
    try {
      // Insert folders, build oldId → newId map so prompt.folderId
      // references survive across storages that mint fresh ids.
      const folderIdMap = new Map<string, string>();
      if (bundle.folders.length > 0) {
        createdFolders = await this.deps.storage.promptFolders.createMany(
          bundle.folders.map(({ name }) => ({ name }))
        );
        bundle.folders.forEach((src, i) => {
          const next = createdFolders[i];
          if (next) folderIdMap.set(src.id, next.id);
        });
      }

      if (bundle.prompts.length > 0) {
        await this.deps.storage.prompts.createMany(
          bundle.prompts.map((p) => remapPromptInput(p, folderIdMap))
        );
      }
    } catch (error) {
      logger.error(
        "[PromptsEngine] replace import failed after the wipe; restoring the previous library",
        error
      );
      await this.restoreLibrary(
        createdFolders,
        existingFolders,
        existingPrompts
      );
      throw error;
    }
  }

  /**
   * Failure path of {@link replaceAll}: undo the folders the bundle
   * managed to create, then re-create the snapshot. Ids are re-minted
   * by the storage, so prompt.folderId is remapped the same way an
   * import remaps it. Best effort — a restore error is logged, and
   * the original failure is what the caller sees.
   */
  private async restoreLibrary(
    createdFolders: PromptFolder[],
    folders: PromptFolder[],
    prompts: Prompt[]
  ): Promise<void> {
    try {
      await Promise.all(
        createdFolders.map((f) => this.deps.storage.promptFolders.delete(f.id))
      );
      const folderIdMap = new Map<string, string>();
      if (folders.length > 0) {
        const restored = await this.deps.storage.promptFolders.createMany(
          folders.map(({ name }) => ({ name }))
        );
        folders.forEach((src, i) => {
          const next = restored[i];
          if (next) folderIdMap.set(src.id, next.id);
        });
      }
      if (prompts.length > 0) {
        await this.deps.storage.prompts.createMany(
          prompts.map((p) => remapPromptInput(p, folderIdMap))
        );
      }
    } catch (restoreError) {
      logger.error(
        "[PromptsEngine] could not restore the prompt library after a failed replace import",
        restoreError
      );
    }
  }

  /**
   * Add-only merge. Used by `importBundle({ mode: "merge" })`.
   *
   * Folders are matched by name (case-insensitive, mirroring
   * `validateFolderName`) and reused — bundle ids are not stable
   * across storages, so id matching would never hit. Prompts must be
   * NEW: any bundle prompt whose name collides (case-insensitive)
   * with an existing prompt in its target folder — or with another
   * bundle prompt landing in the same folder — is a conflict. Every
   * conflict is detected BEFORE any write, so a conflicting bundle
   * imports nothing at all (Bug 83130). Returns the conflict list;
   * empty means everything was persisted.
   */
  private async mergeBundle(bundle: PromptBundle): Promise<ImportError[]> {
    const [existingFolders, existingPrompts] = await Promise.all([
      this.deps.storage.promptFolders.readAll(),
      this.deps.storage.prompts.readAll(),
    ]);

    const folderByName = new Map(
      existingFolders.map((f) => [f.name.toLowerCase(), f] as const)
    );
    // Bundle folder id → existing folder id, or null when the folder
    // is new (it cannot hold existing prompts, so no conflict there).
    // Two NEW bundle folders sharing a name were already rejected by
    // `validateBundleEntries`, so the map built from existing folders
    // alone is enough here (Bug 84425).
    const folderTarget = new Map<string, string | null>();
    const newFolderInputs: Array<{ name: string }> = [];
    const newFolderSources: PromptFolder[] = [];

    for (const f of bundle.folders) {
      const existing = folderByName.get(f.name.toLowerCase());
      if (existing) {
        folderTarget.set(f.id, existing.id);
      } else {
        folderTarget.set(f.id, null);
        newFolderInputs.push({ name: f.name });
        newFolderSources.push(f);
      }
    }

    // Conflict scan over the whole bundle before any write.
    const promptKey = (name: string, folderScope: string | null) =>
      `${name.toLowerCase()}\x00${folderScope ?? ""}`;
    const existingKeys = new Set(
      existingPrompts.map((p) => promptKey(p.name, p.folderId ?? null))
    );
    const bundleKeys = new Set<string>();
    const conflicts: ImportError[] = [];

    for (const p of bundle.prompts) {
      // Scope for collision purposes: the existing folder id when the
      // bundle folder maps onto one, otherwise the bundle folder id
      // itself (new folders still get intra-bundle duplicate checks).
      const scope = p.folderId
        ? (folderTarget.get(p.folderId) ?? `<new>${p.folderId}`)
        : null;
      const key = promptKey(p.name, scope);
      if (existingKeys.has(key) || bundleKeys.has(key)) {
        conflicts.push({
          kind: "prompt",
          ref: p.name,
          error: {
            field: "name",
            message: "Prompt name already exists in this folder",
            code: "conflict",
          },
        });
        continue;
      }
      bundleKeys.add(key);
    }
    if (conflicts.length > 0) return conflicts;

    const folderIdMap = new Map<string, string>();
    for (const [bundleId, existingId] of folderTarget) {
      if (existingId) folderIdMap.set(bundleId, existingId);
    }
    if (newFolderInputs.length > 0) {
      const persisted =
        await this.deps.storage.promptFolders.createMany(newFolderInputs);
      newFolderSources.forEach((src, i) => {
        const next = persisted[i];
        if (next) folderIdMap.set(src.id, next.id);
      });
    }

    const newPromptInputs = bundle.prompts.map((p) =>
      remapPromptInput(p, folderIdMap)
    );
    if (newPromptInputs.length > 0) {
      await this.deps.storage.prompts.createMany(newPromptInputs);
    }
    return [];
  }
}

/**
 * Verify every prompt's `folderId` inside a bundle resolves against
 * a folder also inside the bundle. Returns one `ImportError` per
 * dangling reference.
 */
function validateBundleReferences(bundle: PromptBundle): ImportError[] {
  const folderIds = new Set(bundle.folders.map((f) => f.id));
  const errors: ImportError[] = [];
  for (const prompt of bundle.prompts) {
    if (prompt.folderId && !folderIds.has(prompt.folderId)) {
      errors.push({
        kind: "prompt",
        ref: prompt.id,
        error: {
          field: "name",
          message: `Prompt '${prompt.name}' references missing folder '${prompt.folderId}'`,
          code: "not_found",
        },
      });
    }
  }
  return errors;
}

/**
 * Per-entry rules shared by both import modes, run before any
 * storage call. Mirrors what `create` / `update` / `createFolder` /
 * `renameFolder` enforce one entry at a time — via the same
 * `validation.ts` helpers, so the rules cannot drift:
 *
 * - folder name non-empty and unique inside the bundle
 *   (case-insensitive) — Bug 84425 (merge created twins), and the
 *   same gap in replace mode;
 * - prompt name non-empty and unique per target folder inside the
 *   bundle (case-insensitive) — Bug 84424 (replace accepted twins);
 * - prompt text non-empty — the storage 400 that used to arrive
 *   after part of the bundle was written (Bug 84421) or after the
 *   library was wiped (Bug 84422).
 *
 * Uniqueness is checked against the entries seen so far, so the
 * SECOND twin is the one reported — matching the single-entry
 * endpoints, where the entry that arrives last is rejected.
 */
function validateBundleEntries(bundle: PromptBundle): ImportError[] {
  const errors: ImportError[] = [];

  const seenFolders: PromptFolder[] = [];
  for (const folder of bundle.folders) {
    const error = validateFolderName(seenFolders, folder.name);
    if (error) {
      errors.push({
        kind: "folder",
        ref: folder.name.trim() || folder.id,
        error,
      });
      continue;
    }
    seenFolders.push(folder);
  }

  // Scope prompts by their bundle folder id: bundle folder names are
  // unique (checked above) and every folderId resolves inside the
  // bundle (`validateBundleReferences`), so the bundle id identifies
  // the target folder in both modes.
  const seenPrompts: Prompt[] = [];
  for (const prompt of bundle.prompts) {
    const nameError = validatePromptName(
      seenPrompts,
      prompt.name,
      prompt.folderId ?? null
    );
    const error = nameError ?? validatePromptText(prompt.text);
    if (error) {
      errors.push({
        kind: "prompt",
        ref: prompt.name.trim() || prompt.id,
        error,
      });
      continue;
    }
    seenPrompts.push(prompt);
  }

  return errors;
}

/**
 * Build the storage input for a bundle prompt, translating its bundle
 * `folderId` through `folderIdMap` (bundle id → persisted id). A
 * reference the map does not know is dropped to the root rather than
 * forwarded, since the bundle id means nothing to the storage.
 */
function remapPromptInput(
  prompt: Prompt,
  folderIdMap: Map<string, string>
): Omit<Prompt, "id" | "createdAt" | "updatedAt"> {
  const next: Omit<Prompt, "id" | "createdAt" | "updatedAt"> = {
    name: prompt.name,
    text: prompt.text,
  };
  if (prompt.folderId) {
    const remapped = folderIdMap.get(prompt.folderId);
    if (remapped) next.folderId = remapped;
  }
  return next;
}
