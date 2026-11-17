// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

let mockComposerNotice: unknown = undefined;

vi.mock("../../../../widget-config", () => ({
  useWidgetConfig: () => ({ composerNotice: mockComposerNotice }),
}));

vi.mock("../../../components/icon", () => ({
  Icon: ({ name }: { name: string }) => <span data-testid={`icon-${name}`} />,
}));

vi.mock("../../../providers/ComponentsProvider", () => ({
  useComponents: () => ({
    Button: ({
      children,
      ...props
    }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
      <button {...props}>{children}</button>
    ),
  }),
}));

import { ComposerNotice } from "../sub-components/ComposerNotice";

describe("ComposerNotice", () => {
  beforeEach(() => {
    mockComposerNotice = undefined;
  });

  it("renders nothing without a notice", () => {
    const { container } = render(<ComposerNotice />);
    expect(container).toBeEmptyDOMElement();
    mockComposerNotice = null;
    const { container: again } = render(<ComposerNotice />);
    expect(again).toBeEmptyDOMElement();
  });

  it("shows the state with its warning icon, description and action", () => {
    const onClick = vi.fn();
    mockComposerNotice = {
      title: "AI paused",
      description: "The wallet is out of funds",
      action: { text: "Top up wallet", onClick },
      blocksSending: true,
    };
    render(<ComposerNotice />);
    const notice = screen.getByTestId("composer-notice");
    expect(notice).toHaveAttribute("role", "status");
    expect(notice).toHaveAttribute("data-blocks-sending", "true");
    expect(notice).toContainElement(screen.getByTestId("icon-attention"));
    expect(screen.getByTestId("composer-notice-title")).toHaveTextContent(
      "AI paused"
    );
    expect(screen.getByTestId("composer-notice-description")).toHaveTextContent(
      "The wallet is out of funds"
    );
    fireEvent.click(screen.getByTestId("composer-notice-action"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("leaves out the description and the button when not given", () => {
    mockComposerNotice = { title: "Contact your administrator" };
    render(<ComposerNotice />);
    expect(screen.queryByTestId("composer-notice-description")).toBeNull();
    expect(screen.queryByTestId("composer-notice-action")).toBeNull();
    expect(screen.getByTestId("composer-notice")).not.toHaveAttribute(
      "data-blocks-sending"
    );
  });

  it("survives a throwing action", () => {
    mockComposerNotice = {
      title: "AI paused",
      action: {
        text: "Boom",
        onClick: () => {
          throw new Error("host blew up");
        },
      },
    };
    render(<ComposerNotice />);
    expect(() =>
      fireEvent.click(screen.getByTestId("composer-notice-action"))
    ).not.toThrow();
  });
});
