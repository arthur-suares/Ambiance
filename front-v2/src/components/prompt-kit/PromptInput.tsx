import React, { createContext, forwardRef, useContext, useEffect, useRef } from "react";

interface PromptInputContextValue {
  value: string;
  onValueChange: (val: string) => void;
  isLoading: boolean;
  onSubmit: () => void;
  disabled: boolean;
}

const PromptInputContext = createContext<PromptInputContextValue>({
  value: "",
  onValueChange: () => {},
  isLoading: false,
  onSubmit: () => {},
  disabled: false,
});

interface PromptInputProps {
  value: string;
  onValueChange: (value: string) => void;
  isLoading?: boolean;
  onSubmit: () => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}

export const PromptInput: React.FC<PromptInputProps> = ({
  value,
  onValueChange,
  isLoading = false,
  onSubmit,
  disabled = false,
  className = "",
  children,
}) => (
  <PromptInputContext.Provider value={{ value, onValueChange, isLoading, onSubmit, disabled }}>
    <div className={`pk-prompt-input ${isLoading ? "is-loading" : ""} ${className}`}>{children}</div>
  </PromptInputContext.Provider>
);

type PromptInputTextareaProps = Omit<
  React.TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value" | "onChange"
>;

export const PromptInputTextarea = forwardRef<HTMLTextAreaElement, PromptInputTextareaProps>(
  ({ onKeyDown, placeholder = "Pergunte qualquer coisa…", className = "", ...props }, forwardedRef) => {
    const { value, onValueChange, onSubmit, disabled } = useContext(PromptInputContext);
    const localRef = useRef<HTMLTextAreaElement | null>(null);

    const assignRef = (node: HTMLTextAreaElement | null) => {
      localRef.current = node;
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    };

    useEffect(() => {
      const el = localRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = `${Math.min(136, Math.max(38, el.scrollHeight))}px`;
    }, [value]);

    return (
      <textarea
        ref={assignRef}
        rows={1}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        className={`pk-prompt-textarea ${className}`}
        onChange={(e) => onValueChange(e.target.value)}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.defaultPrevented) return;
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSubmit();
          }
        }}
        {...props}
      />
    );
  },
);

PromptInputTextarea.displayName = "PromptInputTextarea";

export const PromptInputActions: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = "" }) => (
  <div className={`pk-prompt-actions ${className}`}>{children}</div>
);

export const PromptInputAction: React.FC<{
  tooltip: string;
  children: React.ReactNode;
  className?: string;
}> = ({ tooltip, children, className = "" }) => (
  <div className={`pk-action-wrap ${className}`} title={tooltip}>
    {children}
    <span className="pk-action-tooltip" role="tooltip">
      {tooltip}
    </span>
  </div>
);
