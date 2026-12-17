import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { bootstrap, defaultDataDir } from '../src/main';
import { findDevModel } from '../src/presets';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { discussReflection, saveReflection } from '../src/services/reflections';

const model = findDevModel(defaultDataDir());
it.skipIf(!model)('真实模型 · 讨论伙伴提出异议，保留用户原来的判断', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-reflection-real-'));
  const boot = bootstrap(dir);
  try {
    const { repos } = boot.ctx;
    const backend = createInMemoryBackend();
    await backend.encryptApiKey('dev', model!.apiKey);
    setSecretsBackend(backend);
    const ref = { sourceId: 'dev', modelId: model!.modelId };
    repos.sources.insert({ id: 'dev', name: 'dev', protocol: model!.protocol, baseUrl: model!.baseUrl, models: [] });
    repos.settings.putMany({ defaultModelRef: JSON.stringify(ref) });
    const note = saveReflection(repos, { kind: 'insight', title: '礼貌是否就是疏远？', origin: 'thought', body: '多年没有见面的朋友在同学会上叫我主任，我觉得我们已经生分了。', stance: 'doubt', tags: [], change: '', exception: '', application: '', connections: [] });
    const turn = await discussReflection(repos, note.id, { ...ref, revision: 1, mode: 'challenge', includeSources: false, includeHistory: false, message: '你认为我忽略了哪一种可能？' });
    expect(turn.answer.length).toBeGreaterThan(10);
    expect(repos.reflections.get(note.id)).toEqual(note);
    console.log('[real-model] 合成情境讨论', turn.answer);
  } finally {
    boot.close();
    setSecretsBackend(null);
    rmSync(dir, { recursive: true, force: true });
  }
});
