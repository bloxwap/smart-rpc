import {
  Callout as FumadocsCallout,
  CalloutContainer as FumadocsCalloutContainer,
} from "fumadocs-ui/components/callout";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";
import type { ComponentProps } from "react";

function Table(props: ComponentProps<"table">) {
  return (
    <div
      className="docs-table-scroll prose-no-margin"
      role="region"
      aria-label="Scrollable table"
      tabIndex={0}
    >
      <table {...props} />
    </div>
  );
}

function Callout({ className, ...props }: ComponentProps<typeof FumadocsCallout>) {
  return (
    <FumadocsCallout
      {...props}
      className={["docs-callout border-0 shadow-none", className].filter(Boolean).join(" ")}
    />
  );
}

function CalloutContainer({
  className,
  ...props
}: ComponentProps<typeof FumadocsCalloutContainer>) {
  return (
    <FumadocsCalloutContainer
      {...props}
      className={["docs-callout border-0 shadow-none", className].filter(Boolean).join(" ")}
    />
  );
}

export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return {
    ...defaultMdxComponents,
    Callout,
    CalloutContainer,
    table: Table,
    ...components,
  };
}

export const useMDXComponents = getMDXComponents;
