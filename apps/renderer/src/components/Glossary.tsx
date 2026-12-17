import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { Modal } from './Modal';

/**
 * 名词说明：给不熟悉叙事学术语的作者看的答疑。
 * 界面上不好懂的词旁边放 <Term>，悬停给一句话，点开定位到这里的完整说明。
 */
export interface GlossaryEntry {
  key: string;
  term: string;
  short: string;
  body: string;
  group: '拆书' | '判断与讨论' | '练习' | '数据与模型';
}

export const GLOSSARY: GlossaryEntry[] = [
  { key: 'collection', group: '判断与讨论', term: '个人积累', short: '把亲历、读法和练习复盘放在一起，保留改过的想法。', body: '认知记录你怎样理解人和事，命题留下仍想追问的问题，素材保存场景与细节，方法整理能复用的写法。用「对照材料」并排看不同来源，标出支持、反例或联想。讨论不会改动你的文字。修订后，可以选择旧版与现在并排看。' },
  { key: 'experiment', group: '练习', term: '创作实验', short: '从积累里选一个问题，换题材或换立场，写出人物的行动与代价。', body: '从积累详情选择实验方向，修改目标再开始。默认只发送训练目标、限制与作答，勾选参考后才会发送记录摘要和你选的材料。也可以把积累带入构思，附在卡片旁边。' },
  { key: 'lens', group: '拆书', term: '拆法', short: '这次从什么角度拆，比如黄金三章、章纲与场景，或者你自己提的问题。', body: '拆法决定 AI 读这几章时要回答哪几个问题。「黄金三章」看开篇为什么让人追读；「章纲与场景」看每章推进了什么、分成哪几场戏；「人性与关系」「社会与处境」「命题与选择」「细节与视角」从文本细节走向不同读法与迁移问题。「自由提问」只回答你写下的那一个问题。同一段原文可以用不同拆法各拆一次，结果互不覆盖。' },
  { key: 'angle', group: '拆书', term: '角度', short: '一种拆法里的一个具体问题，比如「首个冲突」「章末钩子」。', body: '每张卡片都在回答一个角度的问题，卡片顶部会写「回答：……」。判断一张卡片好不好，就看它有没有正面回答这个问题、有没有原文撑着。' },
  { key: 'card', group: '拆书', term: '卡片', short: 'AI 或你写下的一条判断：一句标题、一段说明、几句原文依据。', body: '卡片是拆书的最小单位。它记录一个有依据的判断，也可以留下一种相反的解释和一个给你的问题。卡片之间用关系连起来（承接、因果、铺垫、兑现……），就成了这几章的结构图。结构树、场景流程、列表三种看法用的是同一批卡片。' },
  { key: 'evidence', group: '拆书', term: '原文依据（证据）', short: '卡片引用的原文句子，点一下就跳回书里那一段。', body: 'AI 写卡片时必须逐字引用原文；系统在书里找到这句话才允许建卡片，所以每条依据都能跳回原处核对。找不到的会标「待定位」，只显示当时的引文，不会假装跳到一个差不多的位置。' },
  { key: 'depth', group: '拆书', term: '快速 / 深入', short: '快速：每个角度一张最关键的卡片。深入：同一角度可拆出几种不同写法，并追跨章的铺垫与兑现。', body: '第一次拆一本书建议用快速，几分钟内能看完整体；觉得某几章值得细看时再用深入。深入会多读、多写，用的额度也更多；需要看范围外的章节时，会先停下来问你。' },
  { key: 'scope', group: '拆书', term: '扩大范围', short: 'AI 想多读几章时，会先停下来问你，你不同意就不读。', body: '每次分析只发送你选定的章节。AI 判断某个期待要看后文才知道有没有兑现时，可以申请多读几章，界面会写明原因和要读哪几章、多少字；你点同意之前，它一个字也不会多读。' },
  { key: 'draft', group: '判断与讨论', term: 'AI 草稿 / 我的结论', short: 'AI 写的卡片永远是草稿；你自己写下的结论单独保存，AI 不会改它。', body: '你不需要先学会拆书。AI 先拆一遍，你来判断哪些可信、哪些值得学：可以讨论、改卡片，或者写下自己的结论。结论可以保留好几种读法，不必非选一个。重新分析也不会覆盖你写过的东西。' },
  { key: 'review', group: '判断与讨论', term: '审阅状态', short: '草稿、讨论中、待重读、有争议、已确认：你对这张卡片的态度。', body: '审阅状态由你来标，用来提醒自己哪些还要回去重读、哪些你不同意。设置里的「拆法审阅」会按角度汇总这些标记，帮你看出哪个角度 AI 常拆得不准。' },
  { key: 'stale', group: '判断与讨论', term: '可能需要重看', short: '上层判断所依据的下层卡片改过了，系统提醒你重看，但不会自动改。', body: '当你用「包含」把几张卡片归到一个上层判断下面，之后改了其中某张，上层就会显示「可能需要重看」，并列出是哪几张变了。系统只提醒，不替你改；你看过觉得仍然成立，点「确认仍有效」即可。' },
  { key: 'exercise', group: '练习', term: '练习', short: '从一张卡片出发，换人物、换处境，自己写一遍同样的写法。', body: '练习是拆书的出口：拆到什么就练什么。新建时会写明它来自哪张卡片、练什么、写成什么（开篇结构、场景清单或正文）、有哪些限制。作答区永远是空的，AI 不会替你写。' },
  { key: 'feedback', group: '练习', term: '反馈的三段', short: '硬性条件（字数、场数等数得清的）、结构观察、主观感受，分开写，不打总分。', body: '硬性条件由程序检查，满不满足一目了然；结构观察说你的目标、阻碍、转折、期待有没有立住；主观感受（节奏、爽感、代入感）会说明它为什么是主观的。每条都能点「定位」跳到你写的那一处。反馈只指出问题和方向，不给能直接粘贴的示范句。' },
  { key: 'freeze', group: '练习', term: '提交 / 定稿 / 重写', short: '提交拿反馈，可以继续改；定稿后这一轮只读；重写会基于某个版本开新一轮。', body: '每次提交都会保存一个完整版本，并针对这个版本给反馈。觉得这一轮可以收尾了就「定稿」，之后它不能再改。想换个方向重来，用「基于此版本重写」或「空白再练」开新一轮，旧版本都在，可以随时并排比较。' },
  { key: 'method', group: '练习', term: '方法', short: '你自己总结、愿意以后复用的写法，写清适用和不适用的条件。', body: '从结论、讨论或练习复盘里，把真正有用的写法存成方法：一句主张、什么时候管用、什么时候不管用、你自己的理解。AI 可以给草稿，但只有你点保存才算数。方法可以拿去分析别的书，或者直接出一道练习。' },
  { key: 'token', group: '数据与模型', term: '额度与 token', short: 'token 是模型计费和计长度的单位，中文大约一字一到两个 token。', body: '每次分析都有步数、读取字数、输出 token 三个上限，任一项用完就停下并保留已经写好的卡片。开始前对话框会写明这次的上限，运行中底部的「AI 工作记录」会实时显示用了多少。' },
  { key: 'local', group: '数据与模型', term: '本地保存', short: '书、卡片、练习都只存在这台电脑上；只有你点开始分析时，才会把选定章节发给模型。', body: '墨构不需要账号，也不上传任何东西。API Key 存在系统的安全存储里，界面只显示掩码，备份和导出都不包含它。备份可以恢复到另一个文件夹先检查，确认无误再切换过去。' },
];

const GROUPS: GlossaryEntry['group'][] = ['拆书', '判断与讨论', '练习', '数据与模型'];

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
        <p className="meta">墨构里几个不太直观的词，用写作者的话解释一遍。界面上带 <span className="term-mark term-mark-inline">?</span> 的词都能点开这里。</p>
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
