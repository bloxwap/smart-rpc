import type { ReactNode } from "react";
import { CopyTextButton } from "@/components/ui/copy-text-button";
import { CHAIN_COUNTS } from "@/lib/chains";

const FILE = "smart-rpc.ts";

const SNIPPET = `import { createSmartRpc } from '@bloxwap/smart-rpc';
import { ethereum } from '@bloxwap/smart-rpc/ethereum';
import { hyperevm } from '@bloxwap/smart-rpc/hyperevm';
import { solana } from '@bloxwap/smart-rpc/solana';
import { tron } from '@bloxwap/smart-rpc/tron';

const rpc = createSmartRpc({
  transports: [ethereum(), hyperevm(), solana(), tron()],
});

// Latency-scored, hedged, and cached per chain family.
const [ethBlock, hypeBlock, solSlot, tronBlock] = await Promise.all([
  rpc.request({ chainId: 'eip155:1', method: 'eth_blockNumber' }),
  rpc.request({ chainId: 'eip155:999', method: 'eth_blockNumber' }),
  rpc.request({ chainId: 'solana:mainnet', method: 'getSlot' }),
  rpc.request({ chainId: 'tron:0x2b6653dc', method: 'wallet/getnowblock' }),
]);`;

const KEYWORDS = new Set(["import", "from", "const", "await", "export", "return"]);
const TOKEN = /(\/\/[^\n]*)|('[^'\n]*'|"[^"\n]*"|`[^`]*`)|([A-Za-z_$][\w$]*)|([\s\S])/g;

function highlight(code: string): ReactNode[] {
  const out: ReactNode[] = [];
  let plain = "";
  const flush = () => {
    if (plain !== "") out.push(plain);
    plain = "";
  };
  for (const [, comment, str, word, other] of code.matchAll(TOKEN)) {
    const cls = comment
      ? "syntax-muted"
      : str
        ? "syntax-string"
        : word && KEYWORDS.has(word)
          ? "syntax-keyword"
          : word && /^[A-Z]/.test(word)
            ? "syntax-type"
            : null;
    const text = comment ?? str ?? word ?? other ?? "";
    if (cls === null) {
      plain += text;
    } else {
      flush();
      out.push(
        <span key={out.length} className={cls}>
          {text}
        </span>,
      );
    }
  }
  flush();
  return out;
}

export function HeroCode() {
  return (
    <figure className="code-window" aria-label="Multi-chain routing example with @bloxwap/smart-rpc">
      <figcaption className="code-toolbar">
        <span className="window-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="code-filename">{FILE}</span>
        <span className="code-actions">
          <span className="code-language">TS</span>
          <CopyTextButton text={`${SNIPPET}\n`} ariaLabel="Copy code" />
        </span>
      </figcaption>
      <pre tabIndex={0} aria-label="Multi-chain routing code">
        <code>{highlight(SNIPPET)}</code>
      </pre>
      <p className="code-status">
        <span aria-hidden="true" />
        {CHAIN_COUNTS.all} chains · EVM, SVM, Tron, Bitcoin, TON &amp; XRPL · tree-shakeable ESM
      </p>
    </figure>
  );
}
