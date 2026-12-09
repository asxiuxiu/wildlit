import { forwardRef, type ReactNode } from 'react';
import type { BlockText } from '@inkframe/shared';

export const ParagraphList = forwardRef<HTMLDivElement, { blocks: BlockText[]; flashBlockId: number | null; overlay?: ReactNode }>(
  function ParagraphList({ blocks, flashBlockId, overlay }, ref) {
    return (
      <div className="reader-page" ref={ref}>
        {overlay}
        {blocks.filter((block) => block.kind !== 'blank').map((block) => {
          const className = [block.kind === 'heading' ? 'heading' : '', flashBlockId === block.id ? 'flash' : ''].filter(Boolean).join(' ');
          return (
            <p key={block.id} data-block-id={block.id} className={className || undefined}>
              {block.text === '' ? '\u00a0' : block.text}
            </p>
          );
        })}
      </div>
    );
  },
);
