import type { Topic, TopicAction } from '@inkframe/shared';
import { api } from '../lib/api';
import { useUi } from '../store';
import { install, readLocal, storeLocal } from './topics';

// 展开与分支始终延用同一话题。先复制本机草稿，只有话题提交成功后才移除旧键。
export async function develop(topic:Topic, dir:string, options:{id?:string; name?:string} = {}) {
  return saveAsPlan(topic,dir,{op:'develop',...options});
}

export async function saveAsPlan(topic:Topic,dir:string,action:Extract<TopicAction,{op:'develop'|'adopt'}>) {
  const prefix = 'inkframe:studio:'+dir+':';
  const old = prefix+'collect:'+topic.id+':';
  const next = prefix+'plan:'+topic.id+':';
  const migrating = topic.purpose === 'collect';
  const copies = new Map<string,string>();
  let result:Topic;
  try {
    if (migrating) {
      for (const key of Object.keys(localStorage).filter(k=>k.startsWith(old))) {
        const value = readLocal(key);
        const target = next+key.slice(old.length);
        if (value && !readLocal(target)) {
          if (!storeLocal(target,value)) throw new Error('本机存储空间不足，原有草稿已保留。请清理空间重试。');
          copies.set(key,value);
        }
      }
    }
    result = await api.changeTopic(topic,action);
  } catch (e) {
    for (const [key,value] of copies) if (readLocal(next+key.slice(old.length)) === value) storeLocal(next+key.slice(old.length),'');
    throw e;
  }
  install(result);
  if (migrating) {
    for (const [key,value] of copies) if (readLocal(key) === value) storeLocal(key,'');
    if (readLocal(prefix+'collect:last') === topic.id) storeLocal(prefix+'collect:last','');
    if (!storeLocal(prefix+'plan:last',topic.id)) useUi.getState().showToast({message:'已保留对话，本机未能记住上次的位置。'});
  }
  return result;
}
