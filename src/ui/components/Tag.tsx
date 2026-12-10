import type { ReactNode } from 'react';
import './components.css';

export interface TagProps {
  children: ReactNode;
  /** hw / sw tint the tag like hardware / digital items; alert outlines it. The text must carry the meaning too. */
  tone?: 'neutral' | 'hw' | 'sw' | 'alert';
  title?: string;
}

export function Tag({ children, tone = 'neutral', title }: TagProps) {
  return (
    <span className={tone === 'neutral' ? 'tag' : `tag tag-${tone}`} title={title}>
      {children}
    </span>
  );
}
