import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export default function MarkdownRenderer({ content, onOpenLink }: { content: string; onOpenLink(url: string): void }) {
  return <div className="markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{
    a: ({ href, children }) => href ? <a href={href} onClick={(event) => { event.preventDefault(); onOpenLink(href); }}>{children}</a> : <span>{children}</span>,
    img: ({ alt }) => <span className="muted">[Remote image not loaded{alt ? `: ${alt}` : ''}]</span>,
  }}>{content}</ReactMarkdown></div>;
}
