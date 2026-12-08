import type { ThreadMessageLike } from "@assistant-ui/react";
import { vi } from "vitest";
import type { Model } from "../../../../shared/model";
import type { ProviderCredentials } from "../../../../shared/provider-credentials";
import type {
  SendMessageArgs,
  SendMessageResult,
} from "../../../../shared/send-message-args";
import type { Profile } from "../../../types";
import { AbstractBaseProvider } from "../../../providers";
import { registerProvider, unregisterProvider } from "../../../providers";
import type { StorageAdapter } from "../../../storage";

export const checkProviderMock = vi.fn();
export const getProviderModelsMock = vi.fn();

/**
 * Drives the tool-capability probe. Receives the `sendMessage` args and
 * returns `true` to make the stub emit a `probe_echo` tool-call (i.e. the
 * model "supports tools" on that transport). The probe tries
 * `useResponsesApi: true` first and falls back to `false`, so a test can
 * simulate a model that only calls tools through one transport by keying
 * off the flag. Defaults to `false` (no tool support on either transport).
 * `"rejected"` answers as a provider refusing the request (HTTP 400).
 */
export const sendMessageProbeMock = vi.fn(
  (_args: SendMessageArgs): boolean | "rejected" => false
);

/** What the stub's `responsesOnly` answers; `false` by default. */
export const responsesOnlyMock = vi.fn((): boolean => false);

/** Credentials the probe constructed the stub with, newest first. */
export const probeCredsLog: ProviderCredentials[] = [];

export class StubProfileProvider extends AbstractBaseProvider {
  constructor(creds: ProviderCredentials) {
    super(creds);
    probeCredsLog.unshift(creds);
  }
  async *sendMessage(args: SendMessageArgs): AsyncGenerator<SendMessageResult> {
    const answer = sendMessageProbeMock(args);
    if (answer === "rejected") {
      yield {
        isEnd: true,
        responseMessage: {
          role: "assistant",
          content: "",
          status: {
            type: "incomplete",
            reason: "error",
            error: { code: "bad_request", message: "400 not supported" },
          },
        } as ThreadMessageLike,
      };
    } else if (answer) {
      yield {
        isEnd: true,
        responseMessage: {
          role: "assistant",
          content: [{ type: "tool-call", toolName: "probe_echo" }],
        },
      };
    }
  }
  async sendMessageSync(): Promise<string> {
    return "";
  }
  // Behave like a Responses-capable (OpenAI-family) provider so the probe
  // still tries both transports; `probeCapabilities` gates the Responses
  // probe on this, and the base default (`false`) would otherwise skip it.
  async checkResponsesApi(): Promise<boolean> {
    return true;
  }
  override responsesOnly(): boolean {
    return responsesOnlyMock();
  }
  static getName(): string {
    return "Profile Stub";
  }
  static getBaseUrl(): string {
    return "https://stub";
  }
  static checkProvider = (...args: unknown[]) => checkProviderMock(...args);
  static getProviderModels = (...args: unknown[]) =>
    getProviderModelsMock(...args);
}

export const PROFILE_STUB_TYPE = "profile-stub";

export function registerStubProvider(): void {
  registerProvider(PROFILE_STUB_TYPE, StubProfileProvider);
}

export function unregisterStubProvider(): void {
  unregisterProvider(PROFILE_STUB_TYPE);
}

export function makeStorage(seed: { profiles?: Profile[] } = {}) {
  let profiles: Profile[] = [...(seed.profiles ?? [])];
  let assignments: Record<string, string> = {};

  const storage = {
    profiles: {
      create: vi.fn(
        async (input: Omit<Profile, "id" | "createdAt">): Promise<Profile> => {
          const p: Profile = {
            ...input,
            id: crypto.randomUUID(),
            createdAt: Date.now(),
          } as Profile;
          profiles.push(p);
          return p;
        }
      ),
      createMany: vi.fn(
        async (
          inputs: Omit<Profile, "id" | "createdAt">[]
        ): Promise<Profile[]> => {
          const created = inputs.map(
            (i) =>
              ({
                ...i,
                id: crypto.randomUUID(),
                createdAt: Date.now(),
              }) as Profile
          );
          profiles = [...profiles, ...created];
          return created;
        }
      ),
      readById: vi.fn(async (id: string) => profiles.find((p) => p.id === id)),
      readAll: vi.fn(async () => [...profiles]),
      update: vi.fn(async (p: Profile) => {
        const i = profiles.findIndex((x) => x.id === p.id);
        if (i >= 0) profiles[i] = p;
      }),
      delete: vi.fn(async (id: string) => {
        profiles = profiles.filter((p) => p.id !== id);
      }),
    },
    assignments: {
      create: vi.fn(async (type: string, id: string) => {
        assignments[type] = id;
      }),
      readByType: vi.fn(async (type: string) => assignments[type] ?? null),
      readAll: vi.fn(async () => ({ ...assignments })),
      update: vi.fn(async (type: string, id: string) => {
        assignments[type] = id;
      }),
      upsertMany: vi.fn(async (m: Record<string, string>) => {
        assignments = { ...assignments, ...m };
      }),
      delete: vi.fn(async (type: string) => {
        delete assignments[type];
      }),
      deleteMany: vi.fn(async (types: string[]) => {
        for (const t of types) delete assignments[t];
      }),
    },
    threads: {} as never,
    messages: {} as never,
    prompts: {} as never,
    promptFolders: {} as never,
    preferences: {} as never,
    mcpServers: {} as never,
    toolPrefs: {} as never,
    webSearch: {} as never,
    init: vi.fn(),
    close: vi.fn(),
  } satisfies Partial<StorageAdapter> as unknown as StorageAdapter;

  return {
    storage,
    snapshot: () => ({
      profiles: [...profiles],
      assignments: { ...assignments },
    }),
  };
}

export function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: "p-existing",
    name: "Existing",
    providerType: PROFILE_STUB_TYPE,
    baseUrl: "https://stub",
    key: "k",
    modelId: "m",
    createdAt: 1,
    capabilities: 0xff,
    ...overrides,
  };
}

export function dummyModel(id = "m1"): Model {
  return { id, name: id, provider: PROFILE_STUB_TYPE };
}
