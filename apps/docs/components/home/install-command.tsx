"use client";

import { useId, useState } from "react";
import { CopyTextButton } from "@/components/ui/copy-text-button";
import { packageName } from "@/lib/site";

const MANAGERS = [
  { name: "bun", command: `bun add ${packageName}` },
  { name: "npm", command: `npm install ${packageName}` },
  { name: "pnpm", command: `pnpm add ${packageName}` },
  { name: "yarn", command: `yarn add ${packageName}` },
] as const;

/** Package-manager tabs (bun default) and full-pill copyable install command. */
export function InstallCommand() {
  const id = useId();
  const [selected, setSelected] = useState(0);
  const { command } = MANAGERS[selected]!;

  return (
    <div className="package-install">
      <div className="seg seg--mono" role="tablist" aria-label="Package manager">
        {MANAGERS.map(({ name }, index) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`${id}-tab-${index}`}
            aria-controls={`${id}-command`}
            aria-selected={selected === index}
            tabIndex={selected === index ? 0 : -1}
            onClick={() => setSelected(index)}
            onKeyDown={(event) => {
              let next: number;
              if (event.key === "ArrowRight") next = (index + 1) % MANAGERS.length;
              else if (event.key === "ArrowLeft") next = (index + MANAGERS.length - 1) % MANAGERS.length;
              else if (event.key === "Home") next = 0;
              else if (event.key === "End") next = MANAGERS.length - 1;
              else return;
              event.preventDefault();
              setSelected(next);
              document.getElementById(`${id}-tab-${next}`)?.focus();
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div
        className="install-command"
        role="tabpanel"
        id={`${id}-command`}
        aria-labelledby={`${id}-tab-${selected}`}
        tabIndex={0}
      >
        <span className="install-prompt" aria-hidden="true">
          $
        </span>
        <code>{command}</code>
        <CopyTextButton key={command} text={command} ariaLabel="Copy install command" />
      </div>
      <p className="install-platforms">Bun · Node.js · Browsers · Edge</p>
    </div>
  );
}
