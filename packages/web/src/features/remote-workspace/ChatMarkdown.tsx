// Inspired by T3 Code ChatMarkdown / MarkdownCodeBlock / MarkdownTable / MarkdownDetails
import { isValidElement, memo, type ReactNode, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CopyButton } from "./CopyButton";
import { Icon } from "./Icon";
import {
  classifyDiffLine,
  isDiffLanguage,
  parseFenceMeta,
  serializeTableElement,
  splitMarkdownBlocks,
  type TableCopyFormat,
} from "./markdownBlocks";

const CODE_FOLD_LINE_THRESHOLD = 40;
const CODE_FOLD_PREVIEW_LINES = 24;

function nodeToText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeToText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeToText(node.props.children);
  return "";
}

function extractCodeChildMeta(children: ReactNode): {
  className?: string;
  meta?: string;
  code: string;
} {
  const child = Array.isArray(children) ? children[0] : children;
  if (!isValidElement<{ className?: string; children?: ReactNode; node?: unknown }>(child)) {
    return { code: nodeToText(children) };
  }
  const hastNode = child.props.node as
    | { data?: { meta?: unknown }; properties?: { dataMeta?: unknown; metastring?: unknown } }
    | undefined;
  const rawMeta =
    hastNode?.data?.meta ?? hastNode?.properties?.dataMeta ?? hastNode?.properties?.metastring;
  return {
    className: child.props.className,
    meta: typeof rawMeta === "string" ? rawMeta : undefined,
    code: nodeToText(child.props.children),
  };
}

/** Fenced code with title/filename, line count, diff tinting, folding for long snippets, and copy. */
function CodeBlock({ children }: { children?: ReactNode }) {
  const pre = useRef<HTMLPreElement>(null);
  const { className, meta, code } = extractCodeChildMeta(children);
  const { language, title } = parseFenceMeta(className, meta);
  const [wrap, setWrap] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const rawText = code.endsWith("\n") ? code.slice(0, -1) : code;
  const lines = rawText.length > 0 ? rawText.split("\n") : [];
  const lineCount = lines.length;
  const canFold = lineCount > CODE_FOLD_LINE_THRESHOLD;
  const folded = canFold && !expanded;
  const isDiff = isDiffLanguage(language);
  const heading = title ?? language ?? "código";
  const showLanguageBadge = Boolean(title && language);

  const visibleLines = folded ? lines.slice(0, CODE_FOLD_PREVIEW_LINES) : lines;
  const renderCodeBody = () => {
    if (isDiff) {
      return (
        <code className={className}>
          {visibleLines.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: diff lines are positional within one block.
            <span key={index} className={`rw-code-diff-${classifyDiffLine(line)}`}>
              {line}
              {index < visibleLines.length - 1 ? "\n" : ""}
            </span>
          ))}
        </code>
      );
    }
    if (folded) {
      return <code className={className}>{visibleLines.join("\n")}</code>;
    }
    return children;
  };

  return (
    <div className="rw-code-block" data-language={language ?? undefined}>
      <div className="rw-code-head">
        <span className="rw-code-meta">
          <span className="rw-code-title" title={heading}>
            {heading}
          </span>
          {showLanguageBadge && <span className="rw-code-lang">{language}</span>}
          {lineCount > 1 && (
            <span className="rw-code-lines">{lineCount.toLocaleString("en-US")} linhas</span>
          )}
        </span>
        <span className="rw-code-actions">
          <button
            type="button"
            className="rw-code-wrap"
            aria-pressed={wrap}
            title="Quebrar linhas longas"
            onClick={() => setWrap((on) => !on)}
          >
            Quebrar linhas
          </button>
          <CopyButton
            text={() => rawText || pre.current?.textContent || ""}
            label="Copiar código"
          />
        </span>
      </div>
      <div className={folded ? "rw-code-body is-folded" : "rw-code-body"}>
        <pre ref={pre} className={wrap ? "is-wrapped" : undefined}>
          {renderCodeBody()}
        </pre>
      </div>
      {canFold && (
        <div className="rw-code-fold-bar">
          <button
            type="button"
            className="rw-code-fold-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? "Recolher" : `Mostrar tudo (${lineCount.toLocaleString("en-US")} linhas)`}
          </button>
        </div>
      )}
    </div>
  );
}

const TABLE_FORMATS: ReadonlyArray<{ id: TableCopyFormat; label: string }> = [
  { id: "tsv", label: "TSV" },
  { id: "markdown", label: "Markdown" },
  { id: "csv", label: "CSV" },
];

/** Wide tables scroll inside the message and export as TSV, Markdown, or CSV. */
function TableBlock({ children }: { children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [format, setFormat] = useState<TableCopyFormat>("tsv");
  const serialize = () => {
    const table = box.current?.querySelector("table");
    return table ? serializeTableElement(table, format) : "";
  };
  return (
    <div className="rw-table" ref={box}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard reachable. */}
      <section className="rw-table-scroll" tabIndex={0} aria-label="Tabela">
        <table>{children}</table>
      </section>
      <div className="rw-table-toolbar">
        <fieldset className="rw-table-formats" aria-label="Formato para cópia da tabela">
          {TABLE_FORMATS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`rw-table-format${format === option.id ? " is-active" : ""}`}
              aria-pressed={format === option.id}
              onClick={() => setFormat(option.id)}
            >
              {option.label}
            </button>
          ))}
        </fieldset>
        <CopyButton text={serialize} label="Copiar tabela" className="rw-table-copy" />
      </div>
    </div>
  );
}

const components: Components = {
  table({ children }) {
    return <TableBlock>{children}</TableBlock>;
  },
  pre({ children }) {
    return <CodeBlock>{children}</CodeBlock>;
  },
  details({ children, open }) {
    return (
      <details className="rw-md-details" open={open}>
        {children}
      </details>
    );
  },
  summary({ children }) {
    return (
      <summary className="rw-md-summary">
        <Icon name="chevron" size={11} />
        <span>{children}</span>
      </summary>
    );
  },
  a({ href, children }) {
    const external = !!href && /^https?:/i.test(href);
    return (
      <a href={href} {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
        {children}
      </a>
    );
  },
};

const MemoMarkdownBlock = memo(function MemoMarkdownBlock({ block }: { block: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {block}
    </ReactMarkdown>
  );
});

/** Agent prose: readable markdown, memoized streaming blocks, rich code/table blocks, external links. */
export function ChatMarkdown({ text, streaming }: { text: string; streaming?: boolean }) {
  if (streaming) {
    const blocks = splitMarkdownBlocks(text);
    return (
      <div className="rw-message-text is-streaming">
        {blocks.map((block, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: streaming blocks are append-only in order.
          <MemoMarkdownBlock key={index} block={block} />
        ))}
      </div>
    );
  }
  return (
    <div className="rw-message-text">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
