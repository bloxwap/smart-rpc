import Link from "next/link";
import { ArrowRightIcon } from "@/components/icons";
import { assetUrl } from "@/lib/site";

export default function NotFound() {
  return (
    <main className="not-found">
      <p className="eyebrow">404 / -32601</p>
      <h1>Route not found.</h1>
      <p>
        The page or transport route you requested does not exist on this site. It may have moved, or
        the URL may be mistyped. Head back to the documentation, or explore all 22 supported chains
        on the home page.
      </p>
      <Link href="/docs" className="hig-button btn">
        Open documentation <ArrowRightIcon />
      </Link>
      <nav className="not-found-links" aria-label="Site indexes">
        <a href={assetUrl("/")}>Home</a>
        <a href={assetUrl("/docs/transports/")}>Transports</a>
        <a href={assetUrl("/llms.txt")}>llms.txt</a>
      </nav>
    </main>
  );
}
