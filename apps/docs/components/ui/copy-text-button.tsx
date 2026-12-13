"use client";

import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon } from "@/components/icons";

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below for insecure contexts.
  }

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea?.remove();
    previousFocus?.focus();
  }
}

export function CopyTextButton({
  text,
  label = "Copy",
  ariaLabel,
}: {
  text: string | (() => string);
  label?: string;
  ariaLabel?: string;
}) {
  const [state, setState] = useState<"idle" | "ok" | "failed">("idle");

  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), state === "ok" ? 2000 : 5000);
    return () => window.clearTimeout(timer);
  }, [state]);

  const name = ariaLabel ?? label;

  return (
    <>
      <button
        type="button"
        className="hig-button btn btn--icon copy-btn"
        data-intent="ghost"
        data-shape="icon"
        data-state={state}
        aria-label={name}
        title={state === "ok" ? "Copied!" : state === "failed" ? "Could not copy" : name}
        onClick={async () => {
          const ok = await copyToClipboard(typeof text === "function" ? text() : text);
          setState(ok ? "ok" : "failed");
        }}
      >
        {state === "ok" ? <CheckIcon /> : <CopyIcon />}
      </button>
      <span role="status" className="hig-sr-only">
        {state === "ok"
          ? "Copied to clipboard."
          : state === "failed"
            ? "Could not copy. Select the text to copy it manually."
            : ""}
      </span>
    </>
  );
}
