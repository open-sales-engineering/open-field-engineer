import { lazy, Suspense } from 'react';

const Renderer = lazy(() => import('./MarkdownRenderer'));

export function Markdown({ content, onOpenLink }: { content: string; onOpenLink(url: string): void }) {
  return <Suspense fallback={<p role="status" className="help">Loading formatted content...</p>}>
    <Renderer content={content} onOpenLink={onOpenLink} />
  </Suspense>;
}
