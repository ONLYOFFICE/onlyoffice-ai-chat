import { useComposer } from "@assistant-ui/react";
import { useEffect, useState } from "react";
import type { ConnectedRoomSkill } from "../../../../core/storage";
import { Icon } from "../../../components/icon";
import { Tooltip, TooltipTrigger } from "../../../components/tooltip";
import { useComponents } from "../../../providers/ComponentsProvider";
import { useI18n } from "../../../providers/LocalesProvider";
import { useStores } from "../../../store/context";

// A draft that is a slash and one word: "/" opens the list, "/rep" filters
// it, and the first space (the user writing an ordinary message that
// happens to start with a slash) closes it.
const SLASH_QUERY = /^\/(\S*)$/;

/**
 * The query a draft asks the skills list for, or `null` when the draft does
 * not open it.
 */
export function getSlashQuery(text: string): string | null {
  const match = SLASH_QUERY.exec(text);
  return match ? match[1] : null;
}

/**
 * The skills the chat runs with — every skill of the connected rooms except
 * the ones switched off — that match the query by name or description.
 */
export function filterChatSkills(
  skills: ConnectedRoomSkill[],
  disabledIds: string[],
  query: string
): ConnectedRoomSkill[] {
  const disabled = new Set(disabledIds);
  const needle = query.toLowerCase();
  return skills.filter(
    (skill) =>
      !disabled.has(skill.id) &&
      (needle === "" ||
        skill.name.toLowerCase().includes(needle) ||
        skill.description.toLowerCase().includes(needle))
  );
}

/**
 * The skills of the current chat, listed above the composer while the draft
 * is "/" or "/query". Read-only: a row is neither picked nor inserted — the
 * model reads a skill on its own when a request matches its description, so
 * the list only shows what the chat can do. Each skill is a card with its
 * name and the start of its description; hovering a card shows the whole
 * description. Escape hides the list until the query changes. The input
 * keeps the focus throughout.
 */
const ComposerSkillsMenu = () => {
  const { t } = useI18n();
  const { TooltipContent } = useComponents();
  const { useCloudsStore } = useStores();
  const roomSkills = useCloudsStore((s) => s.roomSkills);
  const disabledSkillIds = useCloudsStore((s) => s.disabledSkillIds);
  const query = useComposer((s) => getSlashQuery(s.text));
  const [dismissedQuery, setDismissedQuery] = useState<string | null>(null);

  const isOpen = query !== null && query !== dismissedQuery;

  useEffect(() => {
    if (!isOpen) return;
    // Capture phase, so the Escape does not also close a host panel the
    // chat sits in.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setDismissedQuery(query);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, query]);

  if (!isOpen) return null;

  const skills = filterChatSkills(roomSkills, disabledSkillIds, query);
  const hasAny = filterChatSkills(roomSkills, disabledSkillIds, "").length > 0;

  return (
    <div
      data-testid="composer-skills-menu"
      className="absolute inset-x-[var(--chat-composer-wrapper-padding-x,12px)] bottom-full z-10 mb-[4px] flex max-h-[var(--chat-skills-menu-max-height,320px)] flex-col overflow-hidden rounded-[6px] border border-[var(--drop-down-menu-border-color)] bg-[var(--drop-down-menu-background-color)] shadow-[var(--drop-down-menu-shadow)]"
    >
      <p className="shrink-0 px-[12px] pt-[8px] pb-[4px] text-[length:var(--fs-11,11px)] leading-[var(--lh-16,16px)] font-semibold text-[var(--text-tertiary)]">
        {t("ConnectedSkills")}
      </p>
      {skills.length === 0 ? (
        <p
          data-testid="composer-skills-menu-empty"
          className="px-[12px] pt-[2px] pb-[10px] text-[length:var(--fs-12,12px)] leading-[var(--lh-16,16px)] text-[var(--text-secondary)]"
        >
          {hasAny
            ? t("NoMatchingSkills").replace("{{query}}", () => query)
            : t("NoConnectedSkills")}
        </p>
      ) : (
        <ul
          aria-label={t("ConnectedSkills")}
          className="grid min-h-0 grid-cols-[repeat(auto-fill,minmax(var(--chat-skills-card-min-width,200px),1fr))] gap-[8px] overflow-y-auto px-[12px] pt-[4px] pb-[12px]"
        >
          {skills.map((skill) => (
            <Tooltip key={`${skill.cloud}:${skill.roomId}:${skill.id}`}>
              <TooltipTrigger asChild>
                <li
                  data-testid="composer-skills-menu-item"
                  className="flex min-w-0 items-start gap-[8px] rounded-[6px] border border-[var(--chat-suggestion-border-color)] p-[8px] hover:bg-[var(--highlight-button-hover)]"
                >
                  <span className="flex size-[24px] shrink-0 items-center justify-center rounded-[4px] bg-[var(--chat-source-skills-background-color)]">
                    <Icon
                      name="source-skills"
                      size={16}
                      color="var(--chat-source-skills-icon-color)"
                    />
                  </span>
                  <span className="flex min-w-0 flex-col gap-[2px]">
                    <span className="truncate text-[length:var(--fs-12,12px)] leading-[var(--lh-16,16px)] font-semibold text-[var(--text-normal)]">
                      {skill.name}
                    </span>
                    <span className="line-clamp-2 text-[length:var(--fs-11,11px)] leading-[var(--lh-14,14px)] text-[var(--text-secondary)]">
                      {skill.description}
                    </span>
                  </span>
                </li>
              </TooltipTrigger>
              <TooltipContent
                side="top"
                align="start"
                sideOffset={4}
                data-testid="composer-skills-menu-tooltip"
                className="max-w-[272px] whitespace-normal break-words text-[length:var(--fs-12,12px)]"
              >
                {skill.description}
              </TooltipContent>
            </Tooltip>
          ))}
        </ul>
      )}
    </div>
  );
};

export { ComposerSkillsMenu };
