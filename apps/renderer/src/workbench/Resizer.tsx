import { PanelResizeHandle } from 'react-resizable-panels';

export function Resizer({ direction = 'horizontal' }: { direction?: 'horizontal' | 'vertical' }) {
  return (
    <PanelResizeHandle
      className="resize-handle"
      style={direction === 'vertical' ? { width: '100%', height: 5, cursor: 'row-resize' } : undefined}
    />
  );
}
