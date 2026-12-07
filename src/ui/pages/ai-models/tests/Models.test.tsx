// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const DAY = 86_400_000;
const allProfiles = [
  { id: "p1", name: "First", providerType: "openai", createdAt: 1 * DAY },
  { id: "p2", name: "Second", providerType: "anthropic", createdAt: 3 * DAY },
];

const store = vi.hoisted(() => ({
  state: {} as {
    profiles: unknown[];
    modelsSort: string;
    setModelsSort: (sort: string) => void;
  },
}));

const resetStore = (profiles: unknown[] = allProfiles) => {
  store.state = {
    profiles,
    modelsSort: "date-added",
    setModelsSort: vi.fn(),
  };
};
resetStore();

vi.mock("../../../providers/LocalesProvider", () => ({
  useI18n: () => ({
    t: (k: string) => (k === "ModelsCount" ? "{{count}} models" : k),
    locale: "en",
  }),
}));

vi.mock("../../../../core/providers", () => ({
  getProviderName: (type: string) => type,
}));

vi.mock("../../../providers/ComponentsProvider", () => ({
  useComponents: () => ({
    Button: ({
      children,
      onClick,
      className,
    }: {
      children: React.ReactNode;
      onClick?: () => void;
      className?: string;
    }) => (
      <button data-testid="add-btn" onClick={onClick} className={className}>
        {children}
      </button>
    ),
    ComboBox: ({
      value,
      valuePrefix,
      items,
      "data-testid": testId,
    }: {
      value?: string;
      valuePrefix?: string;
      items: {
        text: string;
        checked?: boolean;
        onClick: () => void;
        "data-testid"?: string;
      }[];
      "data-testid"?: string;
    }) => (
      <div data-testid={testId}>
        <span data-testid={`${testId}-trigger`}>
          {valuePrefix} {value}
        </span>
        {items.map((item) => (
          <button
            key={item["data-testid"]}
            data-testid={item["data-testid"]}
            data-checked={String(Boolean(item.checked))}
            onClick={item.onClick}
          >
            {item.text}
          </button>
        ))}
      </div>
    ),
  }),
}));

vi.mock("../../../store/context", () => ({
  useStores: () => ({
    useProfilesStore: (selector?: (s: unknown) => unknown) =>
      typeof selector === "function" ? selector(store.state) : store.state,
  }),
}));

vi.mock("../../../components/model-card", () => ({
  ModelCard: ({
    profile,
    isEditing,
    onStartEdit,
    onStopEdit,
  }: {
    profile: { id: string; name: string };
    isEditing: boolean;
    onStartEdit: () => void;
    onStopEdit: () => void;
  }) => (
    <div data-testid={`model-${profile.id}`} data-editing={isEditing}>
      <button data-testid={`edit-${profile.id}`} onClick={onStartEdit}>
        edit
      </button>
      <button data-testid={`close-${profile.id}`} onClick={onStopEdit}>
        close
      </button>
      {profile.name}
    </div>
  ),
}));

vi.mock("../../../components/model-config-cards", () => ({
  AddModelCard: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="add-card">
      <button data-testid="add-card-close" onClick={onClose}>
        close
      </button>
    </div>
  ),
}));

import { Models } from "../sub-components";

const renderedIds = () =>
  screen
    .getAllByTestId(/^model-p/)
    .map((el) => el.getAttribute("data-testid"));

describe("Models", () => {
  beforeEach(() => resetStore());

  it("renders add button and existing profiles", () => {
    render(<Models />);
    expect(screen.getByTestId("add-btn")).toHaveTextContent("AddModel");
    expect(screen.getByTestId("model-p1")).toBeInTheDocument();
    expect(screen.getByTestId("model-p2")).toBeInTheDocument();
  });

  it("opens AddModelCard when Add button is clicked", () => {
    render(<Models />);
    fireEvent.click(screen.getByTestId("add-btn"));
    expect(screen.getByTestId("add-card")).toBeInTheDocument();
  });

  it("closes the Add card when onClose fires", () => {
    render(<Models />);
    fireEvent.click(screen.getByTestId("add-btn"));
    fireEvent.click(screen.getByTestId("add-card-close"));
    expect(screen.queryByTestId("add-card")).not.toBeInTheDocument();
  });

  it("marks a single profile as editing when its onStartEdit fires", () => {
    render(<Models />);
    fireEvent.click(screen.getByTestId("edit-p1"));
    expect(screen.getByTestId("model-p1").dataset.editing).toBe("true");
    expect(screen.getByTestId("model-p2").dataset.editing).toBe("false");
  });

  it("clears editing state via onStopEdit", () => {
    render(<Models />);
    fireEvent.click(screen.getByTestId("edit-p1"));
    fireEvent.click(screen.getByTestId("close-p1"));
    expect(screen.getByTestId("model-p1").dataset.editing).toBe("false");
  });

  describe("sorting", () => {
    it("lists the newest model first by default", () => {
      render(<Models />);
      expect(renderedIds()).toEqual(["model-p2", "model-p1"]);
    });

    it("lists the models in the order the store holds", () => {
      store.state.modelsSort = "name";
      render(<Models />);
      expect(renderedIds()).toEqual(["model-p1", "model-p2"]);
    });

    it("names the picked order in the trigger, uncaptioned, and ticks it in the menu", () => {
      render(<Models />);
      expect(
        screen.getByTestId("ai-models-sort-trigger").textContent?.trim()
      ).toBe("SortDateAdded");
      expect(screen.getByTestId("ai-models-sort-date-added")).toHaveAttribute(
        "data-checked",
        "true"
      );
      expect(screen.getByTestId("ai-models-sort-name")).toHaveTextContent(
        "SortNameAZ"
      );
      expect(screen.getByTestId("ai-models-sort-name")).toHaveAttribute(
        "data-checked",
        "false"
      );
    });

    it("hands the picked order to the store", () => {
      render(<Models />);
      fireEvent.click(screen.getByTestId("ai-models-sort-provider"));
      expect(store.state.setModelsSort).toHaveBeenCalledWith("provider");
    });

    it("offers no order for a single model", () => {
      resetStore([allProfiles[0]]);
      render(<Models />);
      expect(screen.queryByTestId("ai-models-sort")).toBeNull();
    });

    it("puts the order beside the model count, apart from the buttons", () => {
      render(<Models />);
      const header = screen.getByTestId("ai-models-list-header");
      expect(screen.getByTestId("ai-models-count")).toHaveTextContent(
        "2 models"
      );
      expect(header).toContainElement(screen.getByTestId("ai-models-sort"));
      expect(header).not.toContainElement(screen.getByTestId("add-btn"));
    });

    it("keeps the list header while the Add card is open", () => {
      render(<Models />);
      fireEvent.click(screen.getByTestId("add-btn"));
      expect(screen.getByTestId("ai-models-list-header")).toBeInTheDocument();
    });

    it("shows no list header without models", () => {
      resetStore([]);
      render(<Models />);
      expect(screen.queryByTestId("ai-models-list-header")).toBeNull();
    });
  });
});
