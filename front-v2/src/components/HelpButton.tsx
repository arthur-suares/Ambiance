import { useEffect, useId, useRef, useState, type ComponentProps } from "react";

type HelpButtonProps = ComponentProps<"button"> & {
  help: string;
  showOnPress?: boolean;
  placement?: "left" | "above" | "below";
};

export function HelpButton({ help, placement = "below", showOnPress = false, children, onClick, ...props }: HelpButtonProps) {
  const tooltipId = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const visible = (pinned || hovered || focused) && !dismissed;

  useEffect(() => {
    if (!visible) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPinned(false);
        setDismissed(true);
      }
    };
    const closeOutside = (event: PointerEvent) => {
      if (pinned && event.target instanceof Node && !anchor.current?.contains(event.target)) {
        setPinned(false);
        setDismissed(true);
      }
    };
    window.addEventListener("keydown", dismiss);
    window.addEventListener("pointerdown", closeOutside);
    return () => {
      window.removeEventListener("keydown", dismiss);
      window.removeEventListener("pointerdown", closeOutside);
    };
  }, [visible, pinned]);

  return (
    <span
      ref={anchor}
      className={`control-tooltip-anchor control-tooltip-anchor--${placement}`}
      onPointerEnter={(event) => {
        if (event.pointerType === "touch") return;
        setHovered(true);
        if (!focused) setDismissed(false);
      }}
      onPointerLeave={() => setHovered(false)}
    >
      <button
        {...props}
        aria-describedby={tooltipId}
        aria-expanded={showOnPress ? visible : props["aria-expanded"]}
        onClick={(event) => {
          if (showOnPress) {
            setPinned(!pinned);
            setDismissed(pinned);
          }
          onClick?.(event);
        }}
        onFocus={(event) => {
          setFocused(event.currentTarget.matches(":focus-visible"));
          setDismissed(false);
        }}
        onBlur={() => setFocused(false)}
      >
        {children}
      </button>
      <span id={tooltipId} role="tooltip" className="control-tooltip" hidden={!visible}>
        {help}
      </span>
    </span>
  );
}
