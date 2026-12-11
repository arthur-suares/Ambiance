import React from "react";

export type LoaderVariant = "typing" | "dots" | "pulse-dot" | "text-shimmer";
export type LoaderSize = "sm" | "md" | "lg";

interface LoaderProps {
  variant?: LoaderVariant;
  size?: LoaderSize;
  text?: string;
  className?: string;
}

export const Loader: React.FC<LoaderProps> = ({
  variant = "typing",
  size = "md",
  text,
  className = "",
}) => {
  if (variant === "pulse-dot") {
    return (
      <span
        className={`pk-loader pk-loader--pulse pk-loader--${size} ${className}`}
        role="status"
        aria-label={text || "Carregando"}
      >
        <span className="pk-pulse-dot" aria-hidden="true" />
      </span>
    );
  }

  if (variant === "text-shimmer") {
    return (
      <span className={`pk-loader pk-loader--shimmer pk-loader--${size} ${className}`} role="status">
        {text || "Pensando…"}
      </span>
    );
  }

  return (
    <span
      className={`pk-loader pk-loader-typing pk-loader--${size} ${className}`}
      role="status"
      aria-label={text || "Escrevendo resposta"}
    >
      <span className="pk-typing-dot" style={{ animationDelay: "0ms" }} aria-hidden="true" />
      <span className="pk-typing-dot" style={{ animationDelay: "180ms" }} aria-hidden="true" />
      <span className="pk-typing-dot" style={{ animationDelay: "360ms" }} aria-hidden="true" />
    </span>
  );
};
