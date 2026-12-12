import { ownerText } from '../lib/ownerText';
import { useToastStore } from '../stores/toastStore';
import { memo, useEffect, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';
import { cn } from '../ui';

interface CodeBlockProps {
  className?: string;
  children?: ReactNode;
}

function CodeBlock({ className, children }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const rawText = String(children ?? '').replace(/\n$/, '');
  const langMatch = /language-([\w-]+)/.exec(className ?? '');
  const language = langMatch?.[1] ?? '';

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawText);
      setCopied(true);
    } catch {
      useToastStore.getState().showToast('Select the text and press Ctrl+C to copy it.');
    }
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-lg border border-border-subtle bg-canvas">
      <div className="flex items-center justify-between border-b border-border-subtle bg-subtle px-3 py-1.5 text-2xs text-fg-muted">
        <span className="font-mono uppercase tracking-wider">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
          aria-label="Copy code"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 text-xs leading-relaxed font-mono text-fg-primary">
        <code>{rawText}</code>
      </pre>
    </div>
  );
}

export interface MarkdownContentProps {
  content: string;
  className?: string;
}

export const MarkdownContent = memo(function MarkdownContent({
  content,
  className,
}: MarkdownContentProps) {
  return (
    <div
      className={cn(
        'mbots-markdown text-sm leading-relaxed text-fg-primary break-words',
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p className="mb-2.5 last:mb-0">{children}</p>,
          h1: ({ children }) => (
            <h1 className="mt-3 mb-2 text-base font-semibold tracking-tight text-fg-primary first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-3 mb-1.5 text-sm font-semibold tracking-tight text-fg-primary first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-2.5 mb-1 text-sm font-medium text-fg-primary first:mt-0">
              {children}
            </h3>
          ),
          ul: ({ children }) => (
            <ul className="mb-2.5 ml-5 list-disc space-y-1 last:mb-0">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="mb-2.5 ml-5 list-decimal space-y-1 last:mb-0">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2.5 border-l-2 border-accent/50 pl-3 text-fg-secondary italic">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-border-subtle" />,
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ href, children }) => href && /^https?:\/\//i.test(href) ? (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="text-accent dark:text-indigo-300 underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
            >
              {children}
            </a>
          ) : <>{children}</>,
          table: ({ children }) => (
            <div className="my-2.5 last:mb-0 overflow-x-auto rounded-lg border border-border-subtle">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-subtle text-fg-secondary">{children}</thead>
          ),
          th: ({ children }) => (
            <th className="border-b border-border-subtle px-3 py-2 font-semibold">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-t border-border-subtle px-3 py-2 align-top">
              {children}
            </td>
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({ className: codeClass, children }) => {
            const isBlock = Boolean(codeClass) || String(children ?? '').includes('\n');
            if (isBlock) {
              return <CodeBlock className={codeClass}>{children}</CodeBlock>;
            }
            return (
              <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-xs text-fg-primary">
                {children}
              </code>
            );
          },
        }}
      >
        {ownerText(content)}
      </ReactMarkdown>
    </div>
  );
});
