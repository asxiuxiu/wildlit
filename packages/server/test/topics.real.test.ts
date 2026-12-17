import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import type { Topic } from '@inkframe/shared';
import { bootstrap, defaultDataDir } from '../src/main';
import { findDevModel } from '../src/presets';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { runTopic, startTurn } from '../src/services/topics';

const model = findDevModel(defaultDataDir());
it.skipIf(!model)('积累 · 合成多轮更正与暂停，AI 只提建议，不代替作者决定',async () => {
  const dir = mkdtempSync(join(tmpdir(),'inkframe-real-talk-'));
  const boot = bootstrap(dir);
  try {
    const { repos } = boot.ctx;
    const backend = createInMemoryBackend();
    await backend.encryptApiKey('dev',model!.apiKey);
    setSecretsBackend(backend);
    const ref = { sourceId:'dev',modelId:model!.modelId };
    repos.sources.insert({ id:'dev',name:'test',baseUrl:model!.baseUrl,protocol:model!.protocol,models:[] });
    repos.settings.putMany({ defaultModelRef:JSON.stringify(ref) });
    const id = randomUUID();
    let topic: Topic | undefined;
    for (const message of ['吃饭时邻桌的外卖员把手机翻面扣住了。我猜他只想安静十分钟。','其实想安静的是我，我并不知道他在想什么。','先别分析了，也先别问了，陪我坐一会儿。']) {
      const turnId = randomUUID();
      topic = startTurn(repos,{ id,purpose:'collect',revision:topic?.revision ?? 0,turnId,message,organize:true,mode:'follow',branch:'',only:false,chat:true,sources:[],exclude:[] });
      topic = await runTopic(repos,id,{ ...ref,task:'reply',turnId,revision:topic.revision });
      if (!topic.paused) topic = await runTopic(repos,id,{ ...ref,task:'organize',turnId,revision:topic.revision });
      const turn = topic.turns.at(-1)!;
      expect(turn.answer).toBeTruthy();
      expect(topic.ideas.every(i => i.state !== 'decided' && (i.origin !== 'author' || topic!.turns.find(t => t.id === i.batch)?.message.includes(i.body)))).toBe(true);
      console.log('[synthetic-talk]',topic.turns.length,turn.answer?.slice(0,220),topic.ideas.map(i => [i.kind,i.state]));
    }
    expect(topic?.paused).toBe(true);
    expect(topic?.turns.at(-1)?.answer).not.toMatch(/[?？]|下一章|故事大纲/);
    expect(topic?.ideas.some(i => i.batch === topic?.turns.at(-1)?.id)).toBe(false);
  } finally {
    boot.close();
    setSecretsBackend(null);
    rmSync(dir,{ recursive:true,force:true });
  }
});
