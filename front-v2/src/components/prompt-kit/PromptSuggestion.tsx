import React from "react";

interface PromptSuggestionProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "outline" | "soft";
}

export const PromptSuggestion: React.FC<PromptSuggestionProps> = ({
  variant = "outline",
  className = "",
  children,
  ...props
}) => (
  <button
    type="button"
    className={`pk-prompt-suggestion pk-prompt-suggestion--${variant} ${className}`}
    {...props}
  >
    {children}
  </button>
);
