import { openSqlite, type Db } from './driver';
import { migrate } from './migrate';
import { BlockRepo } from './repos/blockRepo';
import { BookRepo } from './repos/bookRepo';
import { ChapterRepo } from './repos/chapterRepo';
import { ContentRepo } from './repos/contentRepo';
import { EdgeRepo } from './repos/edgeRepo';
import { EvidenceRepo } from './repos/evidenceRepo';
import { LensRepo } from './repos/lensRepo';
import { NodeRepo } from './repos/nodeRepo';
import { PositionRepo } from './repos/positionRepo';
import { RunRejectedRepo } from './repos/runRejectedRepo';
import { RunRepo } from './repos/runRepo';
import { SearchRepo } from './repos/searchRepo';
import { SettingsRepo } from './repos/settingsRepo';
import { SourceRepo } from './repos/sourceRepo';
import { ToolCallRepo } from './repos/toolCallRepo';
import { ViewStateRepo } from './repos/viewStateRepo';
import { RunEventRepo } from './repos/runEventRepo';
import { ThreadRepo } from './repos/threadRepo';
import { MessageRepo } from './repos/messageRepo';
import { ConclusionRepo } from './repos/conclusionRepo';
import { NodeRevisionRepo } from './repos/revisionRepo';
import { PracticeRepo } from './repos/practiceRepo';
import { MethodRepo } from './repos/methodRepo';
import { OutlineRepo } from './repos/outlineRepo';
import { MediaRepo } from './repos/mediaRepo';
import { StudioReferenceRepo } from './repos/studioReferenceRepo';
import { TopicRepo } from './repos/topicRepo';
import { ReflectionRepo } from './repos/reflectionRepo';
import { PlanRepo } from './repos/planRepo';

export interface Repos {
  db: Db;
  books: BookRepo;
  contents: ContentRepo;
  blocks: BlockRepo;
  chapters: ChapterRepo;
  positions: PositionRepo;
  settings: SettingsRepo;
  search: SearchRepo;
  sources: SourceRepo;
  lens: LensRepo;
  runs: RunRepo;
  toolCalls: ToolCallRepo;
  runRejected: RunRejectedRepo;
  nodes: NodeRepo;
  edges: EdgeRepo;
  evidence: EvidenceRepo;
  viewStates: ViewStateRepo;
  runEvents: RunEventRepo;
  threads: ThreadRepo;
  messages: MessageRepo;
  conclusions: ConclusionRepo;
  revisions: NodeRevisionRepo;
  practice: PracticeRepo;
  methods: MethodRepo;
  outlines: OutlineRepo;
  topics: TopicRepo;
  media: MediaRepo;
  studioReferences: StudioReferenceRepo;
  reflections: ReflectionRepo;
  plans: PlanRepo;
}

export function createRepos(db: Db): Repos {
  return {
    db,
    books: new BookRepo(db),
    contents: new ContentRepo(db),
    blocks: new BlockRepo(db),
    chapters: new ChapterRepo(db),
    positions: new PositionRepo(db),
    settings: new SettingsRepo(db),
    search: new SearchRepo(db),
    sources: new SourceRepo(db),
    lens: new LensRepo(db),
    runs: new RunRepo(db),
    toolCalls: new ToolCallRepo(db),
    runRejected: new RunRejectedRepo(db),
    nodes: new NodeRepo(db),
    edges: new EdgeRepo(db),
    evidence: new EvidenceRepo(db),
    viewStates: new ViewStateRepo(db),
    runEvents: new RunEventRepo(db),
    threads: new ThreadRepo(db),
    messages: new MessageRepo(db),
    conclusions: new ConclusionRepo(db),
    revisions: new NodeRevisionRepo(db),
    practice: new PracticeRepo(db),
    methods: new MethodRepo(db),
    outlines: new OutlineRepo(db),
    topics: new TopicRepo(db),
    media: new MediaRepo(db),
    studioReferences: new StudioReferenceRepo(db),
    reflections: new ReflectionRepo(db),
    plans: new PlanRepo(db),
  };
}

export function openStore(file: string): Repos {
  const db = openSqlite(file);
  migrate(db);
  return createRepos(db);
}

export { openSqlite, transaction, integrityCheck } from './driver';
export type { Db } from './driver';
export { TopicWatch } from './repos/topicWatch';
export { migrate, migrationPlan, knownSchemaVersion, schemaVersion } from './migrate';
export type { MigrationPlan } from './migrate';
export { BookRepo } from './repos/bookRepo';
export type { BookRow } from './repos/bookRepo';
export { ContentRepo } from './repos/contentRepo';
export { BlockRepo } from './repos/blockRepo';
export type { BlockRow } from './repos/blockRepo';
export { ChapterRepo } from './repos/chapterRepo';
export type { ChapterRow } from './repos/chapterRepo';
export { PositionRepo } from './repos/positionRepo';
export type { ReadPosition } from './repos/positionRepo';
export { SettingsRepo } from './repos/settingsRepo';
export { SearchRepo } from './repos/searchRepo';
export type { SearchHit } from './repos/searchRepo';
export { SourceRepo } from './repos/sourceRepo';
export type { SourceRow } from './repos/sourceRepo';
export { LensRepo } from './repos/lensRepo';
export type { LensRow } from './repos/lensRepo';
export { RunRepo } from './repos/runRepo';
export type { RunRow, RunStatus } from './repos/runRepo';
export { ToolCallRepo } from './repos/toolCallRepo';
export type { ToolCallRow } from './repos/toolCallRepo';
export { RunRejectedRepo } from './repos/runRejectedRepo';
export type { RunRejectedRow } from './repos/runRejectedRepo';
export { NodeRepo } from './repos/nodeRepo';
export type { NodeRow, NodeStatus, NodeOrigin, NodeReview } from './repos/nodeRepo';
export { EdgeRepo } from './repos/edgeRepo';
export type { EdgeRow } from './repos/edgeRepo';
export { EvidenceRepo } from './repos/evidenceRepo';
export type { EvidenceRow, EvidenceStatus, LocatedBy } from './repos/evidenceRepo';
export { ViewStateRepo } from './repos/viewStateRepo';
export type { ViewStateRow } from './repos/viewStateRepo';
export { RunEventRepo } from './repos/runEventRepo';
export type { RunEventRow } from './repos/runEventRepo';
export { ThreadRepo } from './repos/threadRepo';
export type { ThreadRow, ThreadTargetKind } from './repos/threadRepo';
export { MessageRepo } from './repos/messageRepo';
export type { MessageRow } from './repos/messageRepo';
export { ConclusionRepo } from './repos/conclusionRepo';
export type { ConclusionRow, ConclusionReview } from './repos/conclusionRepo';
export { NodeRevisionRepo } from './repos/revisionRepo';
export type { NodeRevisionRow } from './repos/revisionRepo';
export type { NodeContentPatch } from './repos/nodeRepo';
export type { EvidenceRole } from './repos/evidenceRepo';
export { PracticeRepo } from './repos/practiceRepo';
export { MethodRepo } from './repos/methodRepo';
export type { MethodRow, MethodLinkRow, MethodDraftRow, MethodFieldsInput } from './repos/methodRepo';
export type { ExerciseRow, AttemptRow, ArtifactRow, FeedbackRow, VersionRow, ExerciseRowStatus, AttemptRowStatus, FeedbackRowStatus } from './repos/practiceRepo';
