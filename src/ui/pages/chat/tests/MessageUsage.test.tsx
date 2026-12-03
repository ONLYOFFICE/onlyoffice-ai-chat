// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { setUsageDebug } from "../../../../core/providers/usage";

const mockMessage: { current: unknown } = { current: undefined };

vi.mock("@assistant-ui/react", () => ({
  useAuiState: (selector: (s: unknown) => unknown) =>
    selector({ message: mockMessage.current }),
}));

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, isRTL: false }),
}));

import { MessageUsage } from "../sub-components/MessageUsage";

const oneRound = {
  role: "assistant",
  content: [{ type: "text", text: "hi" }],
  status: { type: "complete" },
  metadata: {
    steps: [
      {
        usage: { inputTokens: 500, outputTokens: 40 },
        stats: {
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          reasoningTokens: 12,
          cost: 0.0123,
          costUnit: "usd",
          durationMs: 4200,
          firstTokenMs: 800,
          model: "m",
        },
      },
    ],
  },
};

afterEach(() => {
  setUsageDebug(false);
});

describe("MessageUsage", () => {
  it("renders nothing while the debug mode is off", () => {
    mockMessage.current = oneRound;
    render(<MessageUsage />);
    expect(screen.queryByTestId("assistant-message-usage")).toBeNull();
  });

  it("shows one round on a single line", () => {
    setUsageDebug(true);
    mockMessage.current = oneRound;
    render(<MessageUsage />);
    const line = screen.getByTestId("assistant-message-usage");
    // A zero cache read is shown (a miss), a zero cache write is not.
    expect(line.textContent).toBe(
      "↑ 500 (UsageCacheRead 0) · ↓ 40 (UsageReasoning 12) · $0.012300 · 4.2 s (UsageFirstToken 800 ms) · m"
    );
    expect(line.tagName).toBe("DIV");
    expect(screen.queryByTestId("assistant-message-usage-round")).toBeNull();
  });

  it("shows the last prompt, the summed output and a line per round for a reply of several rounds", () => {
    setUsageDebug(true);
    mockMessage.current = {
      ...oneRound,
      metadata: {
        steps: [
          { usage: { inputTokens: 100, outputTokens: 10 } },
          {
            usage: { inputTokens: 200, outputTokens: 20 },
            stats: { cacheReadTokens: 150, cost: 0.5, costUnit: "credits" },
          },
        ],
      },
    };
    render(<MessageUsage />);
    const block = screen.getByTestId("assistant-message-usage");
    expect(block.tagName).toBe("DETAILS");
    expect(block.querySelector("summary")?.textContent).toBe(
      "↑ 200 (UsageCacheRead 150) · ↓ 30 · 0.500000 credits"
    );
    const rounds = screen.getAllByTestId("assistant-message-usage-round");
    expect(rounds.map((r) => r.textContent)).toEqual([
      "UsageRound: ↑ 100 · ↓ 10",
      "UsageRound: ↑ 200 (UsageCacheRead 150) · ↓ 20 · 0.500000 credits",
    ]);
  });

  it("renders nothing for a reply whose provider reported no usage", () => {
    setUsageDebug(true);
    mockMessage.current = { ...oneRound, metadata: {} };
    render(<MessageUsage />);
    expect(screen.queryByTestId("assistant-message-usage")).toBeNull();
  });

  it("renders nothing while the reply is still streaming", () => {
    setUsageDebug(true);
    mockMessage.current = { ...oneRound, status: { type: "running" } };
    render(<MessageUsage />);
    expect(screen.queryByTestId("assistant-message-usage")).toBeNull();
  });
});
