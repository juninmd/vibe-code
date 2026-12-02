import { isValidElement, type ReactNode, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CopyButton } from "./CopyButton";

/** The `language-x` class remark puts on a fenced block's `<code>`. */
function languageOf(children: ReactNode): string | null {
  const child = Array.isArray(children) ? children[0] : children;
  if (!isValidElement<{ className?: string }>(child)) return null;
  const match = /language-([\w+#.-]+)/.exec(child.props.className ?? "");
  return match ? match[1] : null;
}

/** Fenced code keeps the raw text in the DOM, so copy reads it from there. */
function CodeBlock({ children }: { children?: ReactNode }) {
  const pre = useRef<HTMLPreElement>(null);
  const language = languageOf(children);
  const [wrap, setWrap] = useState(false);
  return (
    <div className="rw-code-block">
      <div className="rw-code-head">
        <span>{language ?? "código"}</span>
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
          <CopyButton text={() => pre.current?.textContent ?? ""} label="Copiar código" />
        </span>
      </div>
      <pre ref={pre} className={wrap ? "is-wrapped" : undefined}>
        {children}
      </pre>
    </div>
  );
}

/** Wide tables scroll inside the message instead of stretching the whole transcript. */
function TableBlock({ children }: { children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const toTsv = () => {
    const rows = box.current?.querySelectorAll("tr") ?? [];
    return Array.from(rows)
      .map((row) =>
        Array.from(row.querySelectorAll("th,td"))
          .map((cell) => (cell.textContent ?? "").replace(/\s+/g, " ").trim())
          .join("\t")
      )
      .join("\n");
  };
  return (
    <div className="rw-table" ref={box}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard reachable. */}
      <div className="rw-table-scroll" tabIndex={0} role="region" aria-label="Tabela">
        <table>{children}</table>
      </div>
      <CopyButton text={toTsv} label="Copiar tabela" className="rw-table-copy" />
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
  a({ href, children }) {
    const external = !!href && /^https?:/i.test(href);
    return (
      <a href={href} {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
        {children}
      </a>
    );
  },
};

/** Agent prose: readable markdown, fenced code with a copy action, links out of the tab. */
export function ChatMarkdown({ text, streaming }: { text: string; streaming?: boolean }) {
  return (
    <div className={`rw-message-text${streaming ? " is-streaming" : ""}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
