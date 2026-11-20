import { useAuiState } from "@assistant-ui/react";
import { useLayoutEffect, useMemo, useRef } from "react";
import type { RefObject } from "react";
import { SKILL_REF_CLASS } from "../../../components/markdown/SkillRefs";
import { splitSkillRefs } from "../../../components/markdown/skill-refs";
import { useStores } from "../../../store/context";

const HIGHLIGHTED_CLASS = "composer-input-highlighted";

type ComposerInputHighlightsProps = {
  /** The composer's input, which this copy sits under. */
  inputRef: RefObject<HTMLTextAreaElement | null>;
};

/**
 * The draft with the skills it calls coloured, drawn under the composer's
 * input. A textarea draws its text in one colour, so while the draft calls a
 * skill ("/name" of a skill of this chat, or the "/query" being typed for
 * the skills menu) the input's own text goes transparent and this copy shows
 * through it - same box, font and wrapping, scrolled together. A draft that
 * calls no skill renders nothing and leaves the input as it is.
 */
const ComposerInputHighlights = ({
  inputRef,
}: ComposerInputHighlightsProps) => {
  const { useCloudsStore } = useStores();
  const roomSkills = useCloudsStore((s) => s.roomSkills);
  const disabledSkillIds = useCloudsStore((s) => s.disabledSkillIds);
  const text = useAuiState((s) => s.composer.text);
  const copyRef = useRef<HTMLDivElement>(null);

  const names = useMemo(() => {
    const disabled = new Set(disabledSkillIds);
    return new Set(
      roomSkills
        .filter((skill) => !disabled.has(skill.id))
        .map((skill) => skill.name)
    );
  }, [roomSkills, disabledSkillIds]);

  const parts = useMemo(
    () =>
      names.size === 0
        ? []
        : splitSkillRefs(text, (name) => names.has(name), { typing: true }),
    [text, names]
  );
  const isActive = parts.some((part) => part.isSkill);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input || !isActive) return;
    input.classList.add(HIGHLIGHTED_CLASS);
    return () => input.classList.remove(HIGHLIGHTED_CLASS);
  }, [inputRef, isActive]);

  // The copy takes the input's inner box - without its scrollbar, which
  // would otherwise wrap the two differently - and follows its scroll.
  useLayoutEffect(() => {
    const input = inputRef.current;
    const copy = copyRef.current;
    if (!input || !copy || !isActive) return;
    const sync = () => {
      copy.style.width = `${input.clientWidth}px`;
      copy.style.height = `${input.clientHeight}px`;
      copy.scrollTop = input.scrollTop;
    };
    sync();
    input.addEventListener("scroll", sync);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(input);
    return () => {
      input.removeEventListener("scroll", sync);
      observer?.disconnect();
    };
  }, [inputRef, isActive, text]);

  if (!isActive) return null;

  return (
    <div
      ref={copyRef}
      aria-hidden="true"
      data-testid="composer-input-highlights"
      className="composer-input composer-input-highlights px-[4px]"
    >
      {parts.map((part, index) =>
        part.isSkill ? (
          <span key={index} className={SKILL_REF_CLASS}>
            {part.text}
          </span>
        ) : (
          part.text
        )
      )}
      {/* A trailing line break has no height of its own in a block. */}
      {"​"}
    </div>
  );
};

export { ComposerInputHighlights };
