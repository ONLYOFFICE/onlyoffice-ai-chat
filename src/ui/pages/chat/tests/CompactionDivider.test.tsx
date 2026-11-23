// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { buildCompactionMessage } from "../../../../core/actions/compaction";

const mockMessage = {
  current: buildCompactionMessage("the recap", {
    coversUntil: "m2",
    coveredCount: 2,
    estimatedTokens: 90,
    contextWindow: 100,
  }),
};

vi.mock("@assistant-ui/react", () => ({
  MessagePrimitive: {
    Root: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="message-root">{children}</div>
    ),
  },
  useAuiState: (selector: (s: unknown) => unknown) =>
    selector({ message: mockMessage.current }),
}));

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, isRTL: false }),
}));

import { CompactionDivider } from "../sub-components/CompactionDivider";

describe("CompactionDivider", () => {
  it("draws the divider and reveals the summary without the preamble", () => {
    render(<CompactionDivider />);
    expect(screen.getByText("ContextCompacted")).toBeTruthy();
    expect(screen.queryByTestId("compaction-divider-summary")).toBeNull();

    fireEvent.click(screen.getByTestId("compaction-divider-toggle"));
    expect(screen.getByTestId("compaction-divider-summary").textContent).toBe(
      "the recap"
    );
    expect(screen.getByText("HideSummary")).toBeTruthy();

    fireEvent.click(screen.getByTestId("compaction-divider-toggle"));
    expect(screen.queryByTestId("compaction-divider-summary")).toBeNull();
  });
});
