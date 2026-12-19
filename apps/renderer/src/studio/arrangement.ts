import type { Idea } from '@inkframe/shared';
import { parseNote } from './worldFields';

export function inOrder(items: Idea[], order: string[]) {
  const ranks = new Map(order.map((id,i) => [id,i]));
  const rank = (i:Idea) => ranks.get(i.id) ?? order.length;
  return [...items].sort((a,b) => rank(a)-rank(b));
}

// 只有明确的秒数能纳入总时长。区间、台词或未填写的项仍按原文显示。
export function seconds(label?:string) {
  const match = /^(\d+(?:\.\d+)?)\s*(?:秒|s)?$/i.exec(label?.trim() ?? '');
  const value = Number(match?.[1]);
  return value > 0 && value < 86400 ? value : undefined;
}

export function sequence(items:Idea[]) {
  let time = 0;
  let known = true;
  const shots = items.map(item => {
    const start = known ? time : undefined;
    const duration = seconds(parseNote('video',item.body).values['时长']);
    if (!duration) known = false;
    else time = Math.round((time+duration)*1000)/1000;
    return {start,duration};
  });
  return {shots,total:known ? time : undefined};
}
