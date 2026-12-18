import { create } from 'zustand';

// 任务归属于话题。切换页面不终止已确认的发送，重返话题仍可停止，不在磁盘保存请求内容。
interface TopicRun {
  controller: AbortController;
  label: string;
  stoppable: boolean;
}
interface Runs {
  pending: Record<string, TopicRun>;
  errors: Record<string, string>;
}
export const useTopicRuns = create<Runs>(() => ({ pending: {}, errors: {} }));

export function updateRun(id: string, run?: TopicRun, error?: string) {
  useTopicRuns.setState(state => {
    const pending = { ...state.pending };
    const errors = { ...state.errors };
    if (run) pending[id] = run;
    else delete pending[id];
    if (error) errors[id] = error;
    else delete errors[id];
    return { pending, errors };
  });
}
