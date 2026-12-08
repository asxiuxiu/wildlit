import { useUi } from '../store';
import { Mochi } from './Mochi';

const CONTENT = {
  practice: { title: '练习', stage: 'S5', description: '从真实分析对象创建练习，独立作答、获得定位反馈并保留版本。', prerequisite: '练习将在拆书、图谱与讨论能力完成后开放。当前不会生成空白练习或 AI 预填答案。' },
  method: { title: '方法', stage: 'S7', description: '把经过验证的结论和练习复盘保存为可复用的方法。', prerequisite: '方法库将在练习与版本能力完成后开放。AI 建议不会自动成为用户方法。' },
  records: { title: '记录', stage: 'S8', description: '查看真实分析运行、练习历史与恢复点，回到之前的工作现场。', prerequisite: '当前已有阅读位置会自动恢复；分析与练习记录将在对应功能实现后出现在这里。' },
  settings: { title: '数据与设置', stage: 'S1 / S8', description: '模型来源、陪伴与外观、阅读、备份、导出和隐私设置。', prerequisite: '当前可在顶栏或状态栏切换墨团明暗主题，在阅读页调整独立排版。模型与数据设置将在对应阶段开放。' },
} as const;

export function FuturePage({ section }: { section: keyof typeof CONTENT }) {
  const content = CONTENT[section];
  const setView = useUi((state) => state.setView);
  return (
    <div className="page future-page">
      <div className="page-heading"><div><h1>{content.title}</h1><p>{content.description}</p></div><span className="stage-badge">{content.stage}</span></div>
      <section className="future-content panel">
        <Mochi />
        <div><h2>这一阶段尚未开放</h2><p>{content.prerequisite}</p><button type="button" className="btn btn-primary" onClick={() => setView({ kind: 'library' })}>返回书库</button></div>
      </section>
    </div>
  );
}
