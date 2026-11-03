import { useComposer } from "@assistant-ui/react";
import { useEffect, useState } from "react";
import type { ConnectedRoomSkill } from "../../../../core/storage";
import { Tooltip, TooltipTrigger } from "../../../components/tooltip";
import { useComponents } from "../../../providers/ComponentsProvider";
import { useI18n } from "../../../providers/LocalesProvider";
import { useStores } from "../../../store/context";

// The colour of the header and the descriptions. Set inline, not as a
// `text-[var(--text-tertiary)]` class: DocSpace restyles every element whose
// class names `--text-tertiary` as a 10px caption (meant for the disclaimer
// under the composer), which would shrink these and knock the description
// off the name's baseline.
const TERTIARY_TEXT = { color: "var(--text-tertiary)" } as const;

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
 * the list only shows what the chat can do. It is a dropdown with one line
 * per skill: the name, then the description cut to what fits; hovering the
 * line shows the whole description. Every text in it is 13px, fixed rather
 * than scaled with the widget's font base, so the host's base size does not
 * set the menu apart from the DocSpace dropdowns
 * (`--chat-skills-menu-font-size` overrides it). Escape hides the list until
 * the query changes. The input keeps the focus throughout.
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
      className="absolute inset-x-[var(--chat-composer-wrapper-padding-x,12px)] bottom-full z-10 mb-[4px] flex max-h-[var(--chat-skills-menu-max-height,273px)] flex-col overflow-hidden rounded-[4px] border border-[var(--drop-down-menu-border-color)] bg-[var(--drop-down-menu-background-color)] py-[var(--dropdown-menu-padding-y,5px)] shadow-[var(--drop-down-menu-shadow)]"
    >
      <p
        className="shrink-0 px-[var(--dropdown-item-padding-start-text,16px)] py-[2px] text-[length:var(--chat-skills-menu-font-size,13px)] leading-[var(--chat-skills-menu-line-height,20px)]"
        style={TERTIARY_TEXT}
      >
        {t("ConnectedSkills")}
      </p>
      {skills.length === 0 ? (
        <p
          data-testid="composer-skills-menu-empty"
          className="px-[var(--dropdown-item-padding-start-text,16px)] py-[2px] text-[length:var(--chat-skills-menu-font-size,13px)] leading-[var(--chat-skills-menu-line-height,20px)] text-[var(--text-secondary)]"
        >
          {hasAny
            ? t("NoMatchingSkills").replace("{{query}}", () => query)
            : t("NoConnectedSkills")}
        </p>
      ) : (
        <ul
          aria-label={t("ConnectedSkills")}
          className="min-h-0 overflow-y-auto"
        >
          {skills.map((skill) => (
            <Tooltip key={`${skill.cloud}:${skill.roomId}:${skill.id}`}>
              <TooltipTrigger asChild>
                <li
                  data-testid="composer-skills-menu-item"
                  className="flex h-[var(--dropdown-item-height,26px)] min-w-0 cursor-default items-center gap-[8px] px-[var(--dropdown-item-padding-start-text,16px)] text-[length:var(--chat-skills-menu-font-size,13px)] leading-[var(--chat-skills-menu-line-height,20px)] hover:bg-[var(--drop-down-menu-item-hover-color)]"
                >
                  <span
                    data-testid="composer-skills-menu-item-name"
                    className="max-w-[50%] shrink-0 truncate text-[var(--drop-down-menu-item-color)]"
                  >
                    {skill.name}
                  </span>
                  <span
                    data-testid="composer-skills-menu-item-description"
                    className="min-w-0 flex-1 truncate"
                    style={TERTIARY_TEXT}
                  >
                    {skill.description}
                  </span>
                </li>
              </TooltipTrigger>
              <TooltipContent
                side="top"
                align="start"
                sideOffset={4}
                className="max-w-[min(400px,var(--radix-tooltip-content-available-width))] whitespace-normal break-words text-[length:var(--chat-skills-menu-font-size,13px)] leading-[var(--chat-skills-menu-line-height,20px)]"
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
