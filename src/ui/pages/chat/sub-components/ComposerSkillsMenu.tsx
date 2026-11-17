import { useComposer } from "@assistant-ui/react";
import { useEffect, useId, useRef, useState } from "react";
import type { RefObject } from "react";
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

// The word being typed at the end of the draft, when it is a slash
// command: "/" opens the list, "/rep" filters it, and the next space closes
// it. It may follow anything, after a space - "/gollum /rep" asks for a
// second skill - but not glue onto a word, so "and/or" opens nothing.
const SLASH_QUERY = /(?:^|\s)\/(\S*)$/;
const SLASH_WORD = /(^|\s)\/\S*$/;
// A skill already called in the draft: "/name" as a word of its own.
const CALLED_SKILL = /(?:^|\s)\/(\S+)(?=\s)/g;

/**
 * The query a draft asks the skills list for, or `null` when the draft does
 * not open it.
 */
export function getSlashQuery(text: string): string | null {
  const match = SLASH_QUERY.exec(text);
  return match ? match[1] : null;
}

/**
 * The names of the skills the draft already calls - every "/name" followed
 * by a space, so not the one still being typed.
 */
export function getCalledSkillNames(text: string): Set<string> {
  return new Set(Array.from(text.matchAll(CALLED_SKILL), (match) => match[1]));
}

/**
 * The draft once a skill is picked: the "/query" being typed at its end
 * becomes the skill's command, and whatever came before it - the request so
 * far, other skills - stays.
 */
export function applySkillPick(text: string, name: string): string {
  return text.replace(
    SLASH_WORD,
    (_word, lead: string) => lead + skillCommand(name)
  );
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
 * The draft a picked skill leaves in the composer: the skill called by name,
 * then a space for the request. It goes to the model as typed — the model
 * already has the skill index and `read_skill`, so naming the skill is
 * enough for it to read and follow that skill.
 */
export function skillCommand(name: string): string {
  return `/${name} `;
}

type ComposerSkillsMenuProps = {
  /** Called with the whole draft once a skill is picked ("/query" replaced). */
  onPick: (draft: string) => void;
  /**
   * The composer's input. The menu reads only the keys typed there, so a
   * dialog, a menu or a host field keeps its own while the draft still ends
   * in "/query".
   */
  inputRef: RefObject<HTMLTextAreaElement | null>;
};

/**
 * The skills of the current chat, listed above the composer while the word
 * being typed at the end of the draft is "/" or "/query" - at its start or
 * after other text, so one message can call several skills. It is a
 * dropdown with one line per skill: the name, then the description cut to
 * what fits; hovering the line shows the whole description. The skills the
 * draft already calls are left out. A click, or Enter / Tab on the row the
 * arrows moved to, picks the skill: the "/query" becomes "/name " and the
 * trailing space closes the list. Every text in it is 13px, fixed rather than scaled with the widget's
 * font base, so the host's base size does not set the menu apart from the
 * DocSpace dropdowns (`--chat-skills-menu-font-size` overrides it). Escape
 * hides the list until the query changes or the draft stops being a slash
 * command. The input keeps the focus
 * throughout: the keys typed in it are read before the composer sees them,
 * and keys typed anywhere else are left alone. The input points at the list
 * and its highlighted row (`aria-controls`, `aria-activedescendant`), so a
 * screen reader follows the arrows without the focus leaving it.
 */
const ComposerSkillsMenu = ({ onPick, inputRef }: ComposerSkillsMenuProps) => {
  const { t } = useI18n();
  const { TooltipContent } = useComponents();
  const { useCloudsStore } = useStores();
  const roomSkills = useCloudsStore((s) => s.roomSkills);
  const disabledSkillIds = useCloudsStore((s) => s.disabledSkillIds);
  const text = useComposer((s) => s.text);
  const query = getSlashQuery(text);
  const [dismissedQuery, setDismissedQuery] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const listboxId = useId();
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  const isOpen = query !== null && query !== dismissedQuery;
  const called = isOpen ? getCalledSkillNames(text) : null;
  const skills =
    isOpen && called
      ? filterChatSkills(roomSkills, disabledSkillIds, query).filter(
          (skill) => !called.has(skill.name)
        )
      : [];
  const active = Math.min(activeIndex, Math.max(skills.length - 1, 0));

  // A new query starts from the first match; leaving the slash command
  // forgets the dismissal, so the next "/" opens the list again.
  useEffect(() => {
    setActiveIndex(0);
    if (query === null) setDismissedQuery(null);
  }, [query]);

  const pick = (skill: ConnectedRoomSkill) =>
    onPick(applySkillPick(text, skill.name));

  // The latest list and handler for the key listener, which is attached once
  // per open menu rather than on every render.
  const keysRef = useRef({ skills, active, pick });
  keysRef.current = { skills, active, pick };

  useEffect(() => {
    if (!isOpen) return;
    // Capture phase: the arrows must not walk the prompt history, Enter must
    // not send the bare "/query", and Escape must not also close a host panel
    // the chat sits in.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target !== inputRef.current) return;
      const { skills: list, active: index, pick: choose } = keysRef.current;
      if (e.key === "Escape") {
        e.stopPropagation();
        setDismissedQuery(query);
        return;
      }
      if (list.length === 0) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setActiveIndex((index + step + list.length) % list.length);
        return;
      }
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        choose(list[index]);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, query, inputRef]);

  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  // The input is rendered by the composer; the menu owns the attributes that
  // tie it to the list. They follow the list (open, the highlighted row) and
  // go away with the menu.
  const hasOptions = skills.length > 0;
  const activeOptionId = hasOptions ? optionId(active) : null;
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-haspopup", "listbox");
    input.setAttribute("aria-expanded", String(isOpen));
    if (isOpen && activeOptionId) {
      input.setAttribute("aria-controls", listboxId);
      input.setAttribute("aria-activedescendant", activeOptionId);
    } else {
      input.removeAttribute("aria-controls");
      input.removeAttribute("aria-activedescendant");
    }
  }, [inputRef, isOpen, listboxId, activeOptionId]);
  useEffect(() => {
    const input = inputRef.current;
    return () => {
      for (const name of [
        "aria-autocomplete",
        "aria-haspopup",
        "aria-expanded",
        "aria-controls",
        "aria-activedescendant",
      ]) {
        input?.removeAttribute(name);
      }
    };
  }, [inputRef]);

  if (!isOpen) return null;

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
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={t("ConnectedSkills")}
          className="min-h-0 overflow-y-auto"
        >
          {skills.map((skill, index) => (
            <Tooltip key={`${skill.cloud}:${skill.roomId}:${skill.id}`}>
              <TooltipTrigger asChild>
                <li
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === active}
                  data-testid="composer-skills-menu-item"
                  className={`flex h-[var(--dropdown-item-height,26px)] min-w-0 cursor-pointer items-center gap-[8px] px-[var(--dropdown-item-padding-start-text,16px)] text-[length:var(--chat-skills-menu-font-size,13px)] leading-[var(--chat-skills-menu-line-height,20px)] hover:bg-[var(--drop-down-menu-item-hover-color)] ${
                    index === active
                      ? "bg-[var(--drop-down-menu-item-hover-color)]"
                      : ""
                  }`}
                  // Keep the focus in the input: a mousedown on the row
                  // would otherwise blur it before the click picks.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => pick(skill)}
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
