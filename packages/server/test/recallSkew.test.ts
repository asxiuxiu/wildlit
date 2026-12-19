import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { Repos } from '@inkframe/db';
import type { Topic } from '@inkframe/shared';
import { warmRecallIndex } from '../src/services/topicRecall';
import { changeTopic, startTurn } from '../src/services/topics';
import { authorize, inputFor, mockProvider, preview, reply, seed, withReplay } from './conversationReplay';

// 极短的应声占多数，另外让同一个词命中超过一页的有效记录。
function distractions(repos:Repos) {
  return repos.db.transaction(() => Array.from({length:416},(_,i) =>
    seed(repos,i < 320 ? ['嗯','好','北门'][i%3]! : '北门，同词干扰，粉笔第' + i + '盒。').id))();
}

// 初建和变更时允许读入待索引的话题。热查单独统计，以免把重扫旧库算进正常开销。
async function track(repos:Repos, ids:string[], bytes?:Map<string,number>) {
  authorize(repos,ids);
  const known = new Set(ids);
  const get = repos.topics.get.bind(repos.topics);
  const reads:string[] = [];
  repos.topics.list = () => { throw new Error('回想不能读取整库'); };
  repos.topics.get = id => {
    const item = get(id);
    if (known.has(id)) {
      reads.push(id);
      if (bytes && item && !bytes.has(id)) bytes.set(id,Buffer.byteLength(JSON.stringify(item)));
    }
    return item;
  };
  expect(await warmRecallIndex(repos)).toEqual({ready:ids.length,total:ids.length});
  expect(reads).toHaveLength(ids.length);
  reads.length = 0;
  return () => reads.splice(0);
}

const response = {text:'记下了。',toolCalls:[],usage:{tokensIn:1,tokensOut:1}};

it('大量应声和同词干扰中能找到长话题里的原句，预览和发送都限制读取条数和字节数',() =>
  withReplay(mockProvider,async repos => {
    const ids = distractions(repos);
    const original = '天文馆北门那座紫铜旧钟，名字叫曼陀铃。';
    const branch = '天文馆北门那座紫铜旧钟，支线里叫风信子。';
    const long:Topic[] = [];
    for (let i=0; i<4; i++) {
      const topic = seed(repos,'这本观察簿里写了许多事。');
      const base = topic.turns[0]!;
      const line = (message:string,side = '') => ({...base,id:randomUUID(),message,branch:side});
      topic.branches = ['另一种猜想'];
      // 干扰话题的多个词散在不同轮次，不能拼起来冒充一次强匹配。
      topic.turns.push(line('紫铜，展柜铺了白绒布。'),line('旧钟，发条搁在窗台。'),line(branch,'另一种猜想'));
      for (let n=0; n<96; n++) topic.turns.push(line('长篇记录'.repeat(1000) + n));
      if (i === 3) topic.turns.push(line(original));
      long.push(repos.topics.save(topic)!);
    }
    const bytes = new Map<string,number>();
    const target = long.at(-1)!;
    const ref = {topicId:target.id,turnId:target.turns.at(-1)!.id};
    const reads = await track(repos,[...ids,...long.map(t=>t.id)],bytes);
    expect(long.reduce((total,t)=>total+bytes.get(t.id)!,0)).toBeGreaterThan(4*1024*1024);
    const short = new Set(ids.slice(0,320));
    function checkReads() {
      const seen = reads();
      expect(seen).toContain(target.id);
      expect(seen.some(id=>short.has(id))).toBe(false);
      expect(seen.length).toBeLessThanOrEqual(12);
      expect(seen.reduce((total,id)=>total+bytes.get(id)!,0)).toBeLessThanOrEqual(4*1024*1024);
    }
    const input = inputFor('你能找找我上次说过的天文馆北门那座紫铜旧钟叫什么吗？',undefined,true);
    const view = preview(repos,input);
    expect(view.recalled).toEqual([{...ref,message:original,at:target.turns.at(-1)!.at}]);
    checkReads();
    const requests:string[] = [];
    const saved = await reply(repos,startTurn(repos,{...input,recallScope:view.recallScope}),mockProvider.modelId,async req => {
      requests.push(JSON.stringify(req.messages));
      return response;
    });
    checkReads();
    expect(saved.turns[0]!.recalled).toEqual([ref]);
    expect(requests[0]).toContain(original);
    expect(requests.join('')).not.toMatch(/风信子|同词干扰|长篇记录|白绒布|发条/);
  }));

it('反复排除、恢复和删除只更新变动项，已排除或删除的来源不会在热查和旧预览实发时重新读出',() =>
  withReplay(mockProvider,async repos => {
    const ids = distractions(repos);
    const places = ['竹溪桥','梨树园','织锦巷','松风台','石榴湾','鹭鸶岛','碧云潭','月牙湖'];
    const old = places.map(place => seed(repos,place + '，纸灯编成了独角兽。'));
    const reads = await track(repos,[...ids,...old.map(t=>t.id)]);
    async function refresh(id:string) {
      reads();
      await warmRecallIndex(repos);
      const touched = reads();
      expect(touched.length).toBeLessThanOrEqual(1);
      expect(touched.every(key => key === id)).toBe(true);
    }
    const removed = new Set<string>();
    for (const [i,source] of old.entries()) {
      const input = inputFor('帮我找找以前我说过的北门、' + places[i] + '。',undefined,true);
      const turn = source.turns[0]!;
      const check = (visible:boolean) => {
        const view = preview(repos,input);
        expect(view.recalled?.map(r=>r.message) ?? []).toEqual(visible ? [turn.message] : []);
        const seen = reads();
        expect(seen.length).toBeLessThanOrEqual(12);
        expect(seen.includes(source.id)).toBe(visible);
        expect(seen.some(id=>removed.has(id))).toBe(false);
        return view.recallScope;
      };
      check(true);
      const excluded = changeTopic(repos,source.id,source.revision,{op:'exclude',id:turn.id,value:true});
      await refresh(source.id);
      check(false);
      const restored = changeTopic(repos,source.id,excluded.revision,{op:'exclude',id:turn.id,value:false});
      await refresh(source.id);
      const recallScope = check(true);
      expect(repos.topics.erase(source.id,restored.revision,false,()=>false)).toBe(true);
      removed.add(source.id);
      await refresh(source.id);
      check(false);
      const requests:string[] = [];
      const saved = await reply(repos,startTurn(repos,{...input,recallScope}),mockProvider.modelId,async req => {
        requests.push(JSON.stringify(req.messages));
        return response;
      });
      expect(requests.length).toBeGreaterThan(0);
      expect(requests.join('')).not.toMatch(/独角兽|同词干扰/);
      expect(saved.turns[0]!.recalled).toBeUndefined();
      const seen = reads();
      expect(seen.length).toBeLessThanOrEqual(12);
      expect(seen.some(id=>removed.has(id))).toBe(false);
    }
  }));
