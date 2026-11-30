import { getProviderName } from "../../core/providers";
import type { Profile } from "../../types";
import type { SettingsAdapter } from "../../shared/settings-adapter";
import logger from "../../shared/logger";

/**
 * The order of the AI Models list in Settings:
 * - `"date-added"` - the newest first; models with no date last;
 * - `"name"` - by name, A to Z;
 * - `"provider"` - by the provider shown under the name, then by name.
 */
export type ModelsSort = "date-added" | "name" | "provider";

/** Every {@link ModelsSort}, in the order the sort menu lists them. */
export const MODELS_SORTS: readonly ModelsSort[] = [
  "date-added",
  "name",
  "provider",
];

/** The order the list starts in until the user picks another one. */
export const DEFAULT_MODELS_SORT: ModelsSort = "date-added";

/**
 * Where the order picked for the AI Models list is kept between page loads
 * (`CreateStoresConfig.modelsSort`) - the host's `SettingsAdapter` will do.
 */
export interface ModelsSortConfig {
  /** Kept under the key `ai-chat.models-sort` (plus the scope). */
  storage: SettingsAdapter;
  /**
   * Keeps apart the choices of different users of one browser profile -
   * the host's user id. Omitted: one choice for everyone.
   */
  scope?: string;
}

const KEY_PREFIX = "ai-chat.models-sort";

const keyOf = ({ scope }: ModelsSortConfig) =>
  scope ? `${KEY_PREFIX}.${scope}` : KEY_PREFIX;

const isModelsSort = (value: unknown): value is ModelsSort =>
  MODELS_SORTS.includes(value as ModelsSort);

/**
 * The order kept in `config.storage`, or {@link DEFAULT_MODELS_SORT} when
 * there is no config, nothing is kept, or what is kept is not an order (a
 * value written by a later version, say).
 */
export function readModelsSort(config?: ModelsSortConfig): ModelsSort {
  if (!config) return DEFAULT_MODELS_SORT;
  try {
    const raw = config.storage.get(keyOf(config));
    return isModelsSort(raw) ? raw : DEFAULT_MODELS_SORT;
  } catch (error) {
    // A storage the browser blocks (private mode, cleared site data) throws:
    // the list still opens, in the default order.
    logger.warn("[models-sort] read failed", error);
    return DEFAULT_MODELS_SORT;
  }
}

/** Keeps `sort` in `config.storage`; a failed write is logged, not thrown. */
export function writeModelsSort(
  config: ModelsSortConfig | undefined,
  sort: ModelsSort
): void {
  if (!config) return;
  try {
    config.storage.set(keyOf(config), sort);
  } catch (error) {
    logger.warn("[models-sort] write failed", error);
  }
}

/**
 * The provider a model card names under the model: the host of a cloud
 * provider's URL, else the provider's display name. The `"provider"` order
 * sorts by this same text, so the groups follow what the user reads.
 */
export function getProfileProviderLabel(profile: Profile): string {
  if (profile.isCloudProvider) {
    try {
      return new URL(profile.baseUrl).hostname;
    } catch {
      return profile.baseUrl;
    }
  }
  return getProviderName(profile.providerType);
}

// A profile with no date - an External one, a gateway model, a record from
// before the field - has `createdAt` missing or not past the epoch.
const dateOf = (profile: Profile): number | null =>
  typeof profile.createdAt === "number" && profile.createdAt > 0
    ? profile.createdAt
    : null;

/**
 * `profiles` in the `sort` order. Names compare in `locale`, ignoring case
 * and reading digits as numbers ("gpt-5" before "gpt-41"). Ties fall back
 * to the name, then to the newest, so the order never depends on the order
 * the storage returned the profiles in.
 *
 * @param profiles - The profiles as the store holds them.
 * @param sort - The order to put them in.
 * @param locale - The interface language, for comparing names.
 * @returns A new array; the input is not modified.
 */
export function sortProfiles(
  profiles: readonly Profile[],
  sort: ModelsSort,
  locale?: string
): Profile[] {
  let collator: Intl.Collator;
  try {
    collator = new Intl.Collator(locale, {
      sensitivity: "base",
      numeric: true,
    });
  } catch {
    // A locale tag the runtime rejects: compare in its default locale.
    collator = new Intl.Collator(undefined, {
      sensitivity: "base",
      numeric: true,
    });
  }

  const byName = (a: Profile, b: Profile) => collator.compare(a.name, b.name);
  const byNewest = (a: Profile, b: Profile) => {
    const da = dateOf(a);
    const db = dateOf(b);
    if (da === db) return 0;
    if (da === null) return 1;
    if (db === null) return -1;
    return db - da;
  };
  const byProvider = (a: Profile, b: Profile) =>
    collator.compare(getProfileProviderLabel(a), getProfileProviderLabel(b));

  const compare = (a: Profile, b: Profile): number => {
    switch (sort) {
      case "name":
        return byName(a, b) || byNewest(a, b);
      case "provider":
        return byProvider(a, b) || byName(a, b) || byNewest(a, b);
      case "date-added":
      default:
        return byNewest(a, b) || byName(a, b);
    }
  };

  return [...profiles].sort(compare);
}
