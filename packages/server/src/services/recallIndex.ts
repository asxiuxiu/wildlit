import { recallEntries, recallTerms } from '@inkframe/core';
import { TopicMemorySchema, type Topic, type TopicMemory, type TopicPreview } from '@inkframe/shared';
import { TopicWatch, type Db, type Repos } from '@inkframe/db';
import { privateMessage } from './topicResearch';

// 每个工作区只在本机内存保留倒排词项与依赖边，不缓存正文，也不复制进备份或同步。
const indexes = new WeakMap<Db, RecallIndex>();
const maxTopicBytes = 2 * 1024 * 1024;
const batch = 32;
const empty = ():TopicMemory => ({ enabled:false,home:false,allowed:[],hidden:[] });
type Terms = Map<string,Set<string>>;

function update(map:Terms, key:string, id:string, add:boolean) {
  let entries = map.get(key);
  if (add) {
    if (!entries) map.set(key,entries=new Set());
    entries.add(id);
  } else if (entries) {
    entries.delete(id);
    if (!entries.size) map.delete(key);
  }
}

export function recallIndex(repos:Repos) {
  let index = indexes.get(repos.db);
  if (!index) indexes.set(repos.db,index = new RecallIndex(repos));
  index.refresh();
  return index;
}

class RecallIndex {
  readonly watch:TopicWatch;
  private previous?:ReturnType<TopicWatch['read']>;
  private readonly terms:Terms = new Map();
  private readonly children:Terms = new Map();
  private readonly documents = new Map<string,{words:Set<string>; roots:Set<string>}>();
  private readonly pending = new Set<string>();
  private scheduled = false;
  private hidden = new Set<string>();
  private readonly failed = new Set<string>();
  memory = empty();
  allowed = new Set<string>();
  private all = false;
  private excluded = new Set<string>();

  constructor(private readonly repos:Repos) {
    this.watch = new TopicWatch(repos.db);
  }

  refresh() {
    const now = this.watch.read(), before = this.previous;
    const reset = !before || before.external !== now.external;
    if (reset || now.policy !== before.policy) {
      const raw = this.repos.settings.getAll().topicMemory;
      const old = this.memory;
      try { this.memory = TopicMemorySchema.parse(JSON.parse(raw ?? '{}')); }
      catch { this.memory = empty(); }
      const wasAll = this.all, excluded = this.excluded;
      this.all = !!(this.memory.recallAll && this.memory.recipient);
      this.excluded = new Set(this.memory.recallAll ? this.memory.recallExcluded : []);
      this.hidden = new Set(this.memory.hidden);
      const rebuild = reset || JSON.stringify(old.hidden) !== JSON.stringify(this.memory.hidden);
      if (rebuild) {
        this.documents.clear();
        this.terms.clear();
        this.children.clear();
        this.pending.clear();
        this.failed.clear();
      }
      if (this.all && wasAll && !rebuild) {
        // 改单条例外或撤销一次联想，不重新枚举整库。
        for (const id of this.excluded) if (!excluded.has(id)) this.refreshTopic(id);
        for (const id of excluded) if (!this.excluded.has(id)) this.refreshTopic(id);
      } else {
        this.allowed = new Set(this.all ? this.repos.topics.activeRecallIds() : this.memory.recipient ? this.memory.recall : []);
        for (const id of this.excluded) this.allowed.delete(id);
        for (const id of this.documents.keys()) if (!this.allowed.has(id)) this.remove(id);
        for (const id of this.pending) if (!this.allowed.has(id)) this.pending.delete(id);
        for (const id of this.failed) if (!this.allowed.has(id)) this.failed.delete(id);
        for (const id of this.allowed) if (!this.documents.has(id)) this.pending.add(id);
      }
    }
    if (before && !reset && now.seq !== before.seq) {
      for (const {id} of this.watch.changedSince(before.seq)) this.refreshTopic(id);
    }
    this.previous = now;
  }

  excludes(id:string) { return this.excluded.has(id); }

  private refreshTopic(id:string) {
    this.remove(id);
    this.pending.delete(id);
    if (this.all) {
      if (!this.excluded.has(id) && this.repos.topics.isRecallActive(id)) this.allowed.add(id);
      else this.allowed.delete(id);
    }
    if (this.allowed.has(id)) this.pending.add(id);
  }

  private remove(id:string) {
    this.failed.delete(id);
    const prev = this.documents.get(id);
    if (!prev) return;
    for (const word of prev.words) update(this.terms,word,id,false);
    for (const root of prev.roots) update(this.children,root,id,false);
    this.documents.delete(id);
  }

  private index(id:string) {
    const words = new Set<string>(), roots = new Set<string>();
    // 不能安全读取整段时无法验证环路。保留普通聊天，拒绝从不完整的图中挑选来源。
    if (this.watch.bytes(id) > maxTopicBytes) { this.failed.add(id); return; }
    const source = this.repos.topics.get(id);
    if (source && !source.paused && !source.archived && source.purpose === 'collect') {
      for (const t of source.turns) {
        for (const ref of t.recalled ?? []) roots.add(ref.topicId);
        for (const ref of t.recallDependencies ?? []) roots.add(ref.topicId);
        for (const s of t.sources) if (s.kind === 'topic') {
          roots.add(s.id);
          for (const root of s.roots ?? []) roots.add(root);
        }
      }
      for (const { t,terms } of recallEntries(source,this.hidden)) {
        if (!privateMessage(t.message)) for (const term of terms) words.add(term);
      }
    }
    for (const word of words) update(this.terms,word,id,true);
    for (const root of roots) update(this.children,root,id,true);
    this.documents.set(id,{words,roots});
  }

  build() {
    let remaining = batch;
    const end = performance.now() + 12;
    for (const id of this.pending) {
      this.pending.delete(id);
      this.failed.delete(id);
      try { this.index(id); } catch { this.failed.add(id); }
      if (!--remaining || performance.now() >= end) break;
    }
    if (this.pending.size && !this.scheduled) {
      this.scheduled = true;
      setImmediate(() => {
        this.scheduled = false;
        if (!this.repos.db.open) return;
        try { this.refresh(); this.build(); } catch { this.previous = undefined; }
      }).unref();
    }
  }

  get progress() {
    return { ready:this.documents.size, total:this.allowed.size };
  }

  get busy() { return this.pending.size > 0; }
  get unavailable() { return !!this.failed.size; }

  find(topic:Topic, view:TopicPreview) {
    this.build();
    if (this.busy || this.unavailable) return [];
    const blocked = new Set([topic.id]);
    for (const id of blocked) {
      for (const child of this.children.get(id) ?? []) {
        blocked.add(child);
        if (blocked.size > 2048) return [];
      }
    }
    const matches = new Map<string,number>();
    const query = (message:string, weight:number) => {
      const keys = [...recallTerms(message)].filter(k => this.terms.has(k));
      keys.sort((a,b) => Number(b.startsWith('@')) - Number(a.startsWith('@')) ||
        this.terms.get(a)!.size - this.terms.get(b)!.size);
      for (const key of keys.slice(0,48)) {
        const ids = this.terms.get(key)!;
        const score = weight * (key.startsWith('@') ? 4 : 1) / Math.log2(2+ids.size);
        let count = 0;
        for (const id of ids) {
          if (++count > 64) break;
          if (!blocked.has(id)) matches.set(id,(matches.get(id) ?? 0)+score);
        }
      }
    };
    query(view.message,2);
    for (const h of view.history.slice(-2)) query(h.message,1);
    return [...matches].sort((a,b)=>b[1]-a[1]).slice(0,12).map(([id])=>id);
  }
}
