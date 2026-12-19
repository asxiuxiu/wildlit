import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { Modal } from './Modal';

/**
 * 名词说明涵盖创作、阅读与模型设置。
 * 界面上不好懂的词旁边放 <Term>，悬停给一句话，点开定位到这里的完整说明。
 */
export interface GlossaryEntry {
  key: string;
  term: string;
  short: string;
  body: string;
  group: '创作' | '拆书' | '判断与讨论' | '数据与模型';
}

export const GLOSSARY: GlossaryEntry[] = [
  { key: 'trails', group: '创作', term: '灵感脉络', short: '找到一段想法的来处、分岔和留下的成果。', body: '可以从左侧打开全部脉络，也可以在对话上方查看这一条。找到想回去的那一轮，点「从这里分岔」，原先的走向会保留。新分支只继承分岔之前的对话和允许共享的材料。' },
  { key: 'world', group: '创作', term: '构思稿', short: '把想留下的设定、人物、画面、分镜和玩法放在一起。', body: '先聊聊，或用「只记下」留下原话。想深入时在输入框旁点「展开构思」。方向随时可以换，草稿在发送前都能改。你决定要留下哪些提议，小说正文也由你写。' },
  { key: 'source-link', group: '创作', term: '来源与复核', short: '记住一个场景、镜头或玩法是从哪些想法发展来的。', body: '在共享材料里选中来源，记录时勾选保留这些联系。在关系图里可以查看它们怎样相连。来源修改后，逐条检查受影响的内容，再决定是否要改写。' },
  { key: 'storyboard', group: '创作', term: '分镜表与首尾帧', short: '按播放顺序排列镜头，给每个镜头配开始和结束时的画面。', body: '在视频里记下镜头，填写明确的秒数就能查看时长。打开分镜表，可调整次序，选择首帧和尾帧，再将镜头带到影像。能否同时发送两张图取决于所选视频服务。' },
  { key: 'materials', group: '创作', term: '制作单和游戏清单', short: '把选中的创意整理成下一步能用的文字或数据。', body: '制作单可以把设定、人物、场景和镜头整理在一起。游戏清单可按玩法、素材和对白查看。导出的资料可以交给外部美术或游戏开发工具，图像和视频文件在影像台单独下载。' },
  { key: 'media-service', group: '创作', term: '影像服务与 MCP', short: '分别选择用来生成图片和视频的模型或外部工具。', body: '从对话上方进入「影像」，打开「影像服务」，添加模型服务，或填写支持 Streamable HTTP 的 MCP 地址、工具名和参数名。生成前先检查要发送的文字、图片和地址。外部服务可能收费，停止等待后任务仍可能继续。' },
  { key: 'collection', group: '判断与讨论', term: '个人积累', short: '把亲历、读法和灵感放在一起，保留改过的想法。', body: '认知记录你怎样理解人和事，命题留下仍想追问的问题，素材保存场景与细节，方法整理能复用的写法。用「对照材料」并排看不同来源，标出支持、反例或联想。讨论不会改动你的文字。修订后，可以选择旧版与现在并排看。' },
  { key: 'lens', group: '拆书', term: '拆法', short: '这次从什么角度拆，比如黄金三章、章纲与场景，或者你自己提的问题。', body: '拆法决定 AI 读这几章时要回答哪几个问题。「黄金三章」看开篇为什么让人追读；「章纲与场景」看每章推进了什么、分成哪几场戏；「人性与关系」「社会与处境」「命题与选择」「细节与视角」从文本细节走向不同读法与迁移问题。「自由提问」只回答你写下的那一个问题。同一段原文可以用不同拆法各拆一次，结果互不覆盖。' },
  { key: 'angle', group: '拆书', term: '角度', short: '一种拆法里的一个具体问题，比如「首个冲突」「章末钩子」。', body: '每张卡片都在回答一个角度的问题，卡片顶部会写「回答：……」。判断一张卡片好不好，就看它有没有正面回答这个问题、有没有原文撑着。' },
  { key: 'card', group: '拆书', term: '卡片', short: 'AI 或你写下的一条判断，包含标题、说明和原文依据。', body: '一条判断可以独立存在。分析跨越多章时，可以按章节看结构树。有关系的卡片可以在图谱里查看，提取的词句可以在语料里检索。自由提问会直接显示回答和原文依据。' },
  { key: 'evidence', group: '拆书', term: '原文依据（证据）', short: '卡片引用的原文句子，点一下就跳回书里那一段。', body: 'AI 写卡片时必须逐字引用原文；系统在书里找到这句话才允许建卡片，所以每条依据都能跳回原处核对。找不到的会标「待定位」，只显示当时的引文，不会假装跳到一个差不多的位置。' },
  { key: 'depth', group: '拆书', term: '快速 / 深入', short: '快速：每个角度一张最关键的卡片。深入：同一角度可拆出几种不同写法，并追跨章的铺垫与兑现。', body: '第一次拆一本书建议用快速，几分钟内能看完整体；觉得某几章值得细看时再用深入。深入会多读、多写，用的额度也更多；需要看范围外的章节时，会先停下来问你。' },
  { key: 'scope', group: '拆书', term: '扩大范围', short: 'AI 想多读几章时，会先停下来问你，你不同意就不读。', body: '每次分析只发送你选定的章节。AI 判断某个期待要看后文才知道有没有兑现时，可以申请多读几章，界面会写明原因和要读哪几章、多少字；你点同意之前，它一个字也不会多读。' },
  { key: 'draft', group: '判断与讨论', term: 'AI 草稿 / 我的结论', short: 'AI 写的卡片永远是草稿；你自己写下的结论单独保存，AI 不会改它。', body: '你不需要先学会拆书。AI 先拆一遍，你来判断哪些可信、哪些值得学：可以讨论、改卡片，或者写下自己的结论。结论可以保留好几种读法，不必非选一个。重新分析也不会覆盖你写过的东西。' },
  { key: 'review', group: '判断与讨论', term: '审阅状态', short: '草稿、讨论中、待重读、有争议、已确认：你对这张卡片的态度。', body: '审阅状态由你来标，用来提醒自己哪些还要回去重读、哪些你不同意。设置里的「拆法审阅」会按角度汇总这些标记，帮你看出哪个角度 AI 常拆得不准。' },
  { key: 'stale', group: '判断与讨论', term: '可能需要重看', short: '上层判断所依据的下层卡片改过了，系统提醒你重看，但不会自动改。', body: '当你用「包含」把几张卡片归到一个上层判断下面，之后改了其中某张，上层就会显示「可能需要重看」，并列出是哪几张变了。系统只提醒，不替你改；你看过觉得仍然成立，点「确认仍有效」即可。' },
  { key: 'method', group: '判断与讨论', term: '方法', short: '你自己总结、愿意以后复用的写法，写清适用和不适用的条件。', body: '从结论和讨论里，把真正有用的写法存成方法：一句主张、什么时候管用、什么时候不管用、你自己的理解。AI 可以给草稿，但只有你点保存才算数。方法可以拿去分析别的书，也可以带到构思里。' },
  { key: 'token', group: '数据与模型', term: '额度与 token', short: 'token 是模型计费和计长度的单位，中文大约一字一到两个 token。', body: '每次分析都有步数、读取字数、输出 token 三个上限，任一项用完就停下并保留已经写好的卡片。开始前对话框会写明这次的上限，运行中底部的「AI 工作记录」会实时显示用了多少。' },
  { key: 'local', group: '数据与模型', term: '本地保存', short: '书、积累和构思优先保存在这台电脑上。', body: '开启同步后会加密上传到自己的仓库，向模型发送材料需要主动操作。API Key 存在系统的安全存储里，界面只显示掩码，备份和导出都不包含它。备份可以恢复到另一个文件夹先检查，确认无误再切换过去。' },
];

const GROUPS: GlossaryEntry['group'][] = ['创作', '拆书', '判断与讨论', '数据与模型'];

interface GlossaryState { open: boolean; focus: string | null; show: (key?: string) => void; hide: () => void }
export const useGlossary = create<GlossaryState>((set) => ({
  open: false,
  focus: null,
  show: (key) => set({ open: true, focus: key ?? null }),
  hide: () => set({ open: false, focus: null }),
}));

const byKey = new Map(GLOSSARY.map((entry) => [entry.key, entry]));

/** 不好懂的词：虚线下划线，悬停给一句话，点开完整说明 */
export function Term({ k, children }: { k: string; children?: ReactNode }) {
  const entry = byKey.get(k);
  const show = useGlossary((state) => state.show);
  if (!entry) return <>{children}</>;
  return (
    <button type="button" className="term" title={`${entry.short}（点开看详细说明）`} onClick={(event) => { event.preventDefault(); event.stopPropagation(); show(k); }}>
      {children ?? entry.term}<span className="term-mark" aria-hidden="true">?</span>
    </button>
  );
}

export function GlossaryDialog() {
  const { open, focus, hide } = useGlossary();
  const [query, setQuery] = useState('');
  const list = useMemo(() => {
    const q = query.trim();
    return q ? GLOSSARY.filter((entry) => entry.term.includes(q) || entry.short.includes(q) || entry.body.includes(q)) : GLOSSARY;
  }, [query]);
  useEffect(() => {
    if (!open || !focus) return;
    const timer = window.setTimeout(() => document.getElementById(`glossary-${focus}`)?.scrollIntoView({ block: 'start' }), 30);
    return () => window.clearTimeout(timer);
  }, [open, focus]);
  useEffect(() => { if (!open) setQuery(''); }, [open]);
  if (!open) return null;
  return (
    <Modal title="名词说明" onClose={hide} width={640} testId="glossary" initialFocus=".glossary-search">
      <div className="modal-body glossary">
        <p className="meta">象外里几个不太直观的词，用写作者的话解释一遍。界面上带 <span className="term-mark term-mark-inline">?</span> 的词都能点开这里。</p>
        <input className="input glossary-search" placeholder="搜索，比如「定稿」「卡片」" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="搜索名词" />
        {GROUPS.map((group) => {
          const items = list.filter((entry) => entry.group === group);
          if (items.length === 0) return null;
          return (
            <section key={group} className="glossary-group">
              <h3 className="glossary-group-title">{group}</h3>
              <dl>
                {items.map((entry) => (
                  <div key={entry.key} id={`glossary-${entry.key}`} className="glossary-entry" data-focus={entry.key === focus}>
                    <dt>{entry.term}</dt>
                    <dd><p className="glossary-short">{entry.short}</p><p>{entry.body}</p></dd>
                  </div>
                ))}
              </dl>
            </section>
          );
        })}
        {list.length === 0 ? <p className="meta">没有找到「{query}」。</p> : null}
      </div>
    </Modal>
  );
}
