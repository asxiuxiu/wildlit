export * from './discussion/topic';
export { recallCandidates, recallableTurnIds, recallEntries, recallIntent, recallTerms } from './discussion/recall';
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

export { LensSpecSchema } from './lens/spec';
export { BUILTIN_LENSES } from './lens/builtins';
export type { LensSpec, LensScope, EvidencePolicy, OutputContract, ExerciseHooks } from './lens/spec';

export {
  NODE_TYPE_REGISTRY,
  getNodeType,
  isValidNodeType,
  OpeningModeSchema,
  OpeningModeAttrsSchema,
  ProtagonistSetupAttrsSchema,
  DesireConflictAttrsSchema,
  FirstConflictAttrsSchema,
  InfoDeliveryAttrsSchema,
  ExpectationStrengthSchema,
  ExpectationAttrsSchema,
  ChapterHookTypeSchema,
  ChapterHookAttrsSchema,
} from './lens/nodeTypes';
export type {
  NodeTypeDef,
  OpeningMode,
  OpeningModeAttrs,
  ProtagonistSetupAttrs,
  DesireConflictAttrs,
  FirstConflictAttrs,
  InfoDeliveryAttrs,
  ExpectationStrength,
  ExpectationAttrs,
  ChapterHookType,
  ChapterHookAttrs,
} from './lens/nodeTypes';

export { RELATION_TYPE_REGISTRY, getRelationType, isValidRelationType, relationIssue } from './lens/relationTypes';
export type { RelationTypeDef } from './lens/relationTypes';

export { stableHash, contentHash, childrenHash, CHILD_RELATION } from './graph/validity';
export type { HashableNode, ChildLink } from './graph/validity';
export { computeStaleness, computeValidity, linkHash } from './node/staleness';
export type { Staleness, StalenessNode, StalenessEdge, ValidityInput, ValidityEdge } from './node/staleness';
export { describeSchema, describeFields } from './lens/describe';
export type { AttrFieldDescription } from './lens/describe';
export { STRUCTURAL_RELATIONS } from './lens/relationTypes';
export { assembleDiscussionContext, DISCUSSION_CONTEXT_LIMIT, DISCUSSION_HISTORY_LIMIT, buildDiscussionSystem } from './discussion/context';
export type { DiscussionContextInput, DiscussionContext } from './discussion/context';
export { extractQuotes, QUOTE_OPEN, QUOTE_CLOSE } from './discussion/quotes';
export { deriveExerciseDraft } from './practice/spec';
export type { DraftInput, DraftSourceNode, DerivedDraft } from './practice/spec';
export { getArtifactDef, registeredArtifactKinds, parseArtifactContent, ArtifactNotImplementedError } from './practice/artifacts/registry';
export type { ArtifactDef } from './practice/artifacts/types';
export { compareParagraphs, fieldStatus } from './practice/compare';
export { countChars, countChapters, checkMaxChars, checkForbidden, checkChapterCount, checkPov } from './practice/constraints';
export type { Segment } from './practice/constraints';
export { machineCheck, isValidTarget, artifactPromptText, artifactPlainText, emptyReport, mergeReport } from './practice/report';
