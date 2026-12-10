import { z } from 'zod';

export const OutlineStageSchema = z.object({
  title: z.string().trim().min(2).max(80),
  summary: z.string().trim().min(8).max(400),
  turningPoints: z.array(z.object({
    kind: z.enum(['推进', '加压', '高潮', '兑现', '余波']),
    finding: z.string().trim().min(8).max(250),
    chapters: z.array(z.number().int().positive()).min(1).max(8),
  })).min(1).max(10),
  openQuestions: z.array(z.string().trim().max(180)).max(6),
});

export type OutlineStage = z.infer<typeof OutlineStageSchema>;

export interface ChapterOutlineEntry {
  ordinal: number;
  chapterTitle: string;
  volume: string;
  card: {
    id: string;
    runId: string;
    title: string;
    role: string;
    beats: string[];
    endState: string;
  } | null;
}

export interface BookOutline {
  entries: ChapterOutlineEntry[];
  progress: { state: 'running' | 'stopping' | 'complete' | 'stopped' | 'failed'; runId: string | null; message?: string } | null;
}
