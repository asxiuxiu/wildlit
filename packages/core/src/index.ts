export * from './domain/book';
export * from './domain/block';
export * from './domain/chapter';
export * from './domain/anchor';

export { DomainError } from './errors';
export type { DomainErrorCode } from './errors';

export { detectCharset, decodeText, countReplacement, normalizeNewlines } from './text/charset';
export type { DecodedText } from './text/charset';

export {
  buildBlocks,
  classifyLines,
  mergeSoftWraps,
  startsWithIndentOrPunct,
  endsSentence,
  countBlocks,
} from './text/blocks';
export type { BuiltText, BuildOptions, LineDraft } from './text/blocks';

export { matchHeading } from './text/heading';
export type { HeadingMatch, HeadingKind } from './text/heading';

export { detectChapters, isLowConfidence } from './chapter/detect';
export type { ChapterDraft, DetectResult, DetectWarning } from './chapter/detect';

export {
  checkCoverage,
  assertCoverage,
  assertContiguous,
} from './chapter/coverage';
export type { CoverageProblem, CoverageProblemCode, CoverageInput } from './chapter/coverage';

export { splitChapter, mergeChapters, renameChapter } from './chapter/reslice';

export { normalizeForMatch, trimQuote } from './anchor/normalize';
export type { NormalizedText } from './anchor/normalize';
export { locateQuote } from './anchor/locate';

export { parsePresets, getPreset } from './model/preset';
export type { ProviderPreset, ProviderProtocol, ModelInfo } from './model/preset';
