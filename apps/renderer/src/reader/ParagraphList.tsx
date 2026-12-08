import type { BlockText } from '@inkframe/shared';

export function ParagraphList({
  blocks,
  flashBlockId,
}: {
  blocks: BlockText[];
  flashBlockId: number | null;
}) {
  return (
    <div className="reader-page">
      {blocks.filter((block) => block.kind !== 'blank').map((block) => {
        const className = [
          block.kind === 'heading' ? 'heading' : '',
          block.kind === 'blank' ? 'blank' : '',
          flashBlockId === block.id ? 'flash' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <p key={block.id} data-block-id={block.id} className={className}>
            {block.text === '' ? '\u00a0' : block.text}
          </p>
        );
      })}
    </div>
  );
}
