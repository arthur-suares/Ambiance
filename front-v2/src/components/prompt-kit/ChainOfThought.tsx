import React, { createContext, useContext, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";

interface StepContextValue {
  open: boolean;
  toggle: () => void;
}

const StepContext = createContext<StepContextValue>({ open: true, toggle: () => {} });

export const ChainOfThought: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = "" }) => (
  <div className={`pk-cot ${className}`} role="region" aria-label="Cadeia de raciocínio">
    {children}
  </div>
);

export const ChainOfThoughtStep: React.FC<{
  children: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
}> = ({ children, defaultOpen = false, className = "" }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <StepContext.Provider value={{ open, toggle: () => setOpen((v) => !v) }}>
      <div className={`pk-cot-step ${open ? "is-open" : ""} ${className}`}>{children}</div>
    </StepContext.Provider>
  );
};

export const ChainOfThoughtTrigger: React.FC<{
  children: React.ReactNode;
  leftIcon?: React.ReactNode;
  className?: string;
}> = ({ children, leftIcon, className = "" }) => {
  const { open, toggle } = useContext(StepContext);
  return (
    <button
      type="button"
      className={`pk-cot-trigger ${className}`}
      aria-expanded={open}
      onClick={toggle}
    >
      <span className="pk-cot-trigger-icon" aria-hidden="true">
        {leftIcon ?? <span className="pk-cot-dot" />}
      </span>
      <span className="pk-cot-trigger-label">{children}</span>
      <span className="pk-cot-chevron" aria-hidden="true">
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </span>
    </button>
  );
};

export const ChainOfThoughtContent: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = "" }) => {
  const { open } = useContext(StepContext);
  if (!open) return null;
  return (
    <div className={`pk-cot-content ${className}`}>
      <div className="pk-cot-connector" aria-hidden="true" />
      <div className="pk-cot-items">{children}</div>
    </div>
  );
};

export const ChainOfThoughtItem: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = "" }) => <div className={`pk-cot-item ${className}`}>{children}</div>;

export const CodeBlock: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = "" }) => <div className={`pk-code-block ${className}`}>{children}</div>;

export const CodeBlockCode: React.FC<{
  code: string;
  language?: string;
}> = ({ code, language = "sql" }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="pk-code-inner">
      <div className="pk-code-head">
        <span className="pk-code-lang">{language}</span>
        <button type="button" className="pk-code-copy" onClick={handleCopy} aria-label="Copiar código">
          {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          <span>{copied ? "Copiado" : "Copiar"}</span>
        </button>
      </div>
      <pre className="pk-code-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
};
