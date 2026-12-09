import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { ModelRef, RunScope } from '@inkframe/shared';

interface StartRunDialogProps {
  bookId: string;
  onStarted: (runId: string) => void;
  onCancel: () => void;
}

export function StartRunDialog({ bookId, onStarted, onCancel }: StartRunDialogProps) {
  const [lenses, setLenses] = useState<Array<{ key: string; version: number; name: string }>>([]);
  const [selectedLens, setSelectedLens] = useState<{ key: string; version: number } | null>(null);
  const [chapterFrom, setChapterFrom] = useState(1);
  const [chapterTo, setChapterTo] = useState(3);
  const [defaultModel, setDefaultModel] = useState<ModelRef | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.seedBuiltinLens().then(() => api.listLens()).then((list) => {
      setLenses(list.map((l) => ({ key: l.key, version: l.version, name: l.name })));
      if (list.length > 0) {
        setSelectedLens({ key: list[0]!.key, version: list[0]!.version });
      }
    });
    api.getDefaultModel().then(setDefaultModel);
  }, []);

  const handleStart = async () => {
    if (!selectedLens || !defaultModel) {
      setError('请先配置默认模型');
      return;
    }

    setStarting(true);
    setError(null);

    try {
      const scope: RunScope = {
        bookId,
        chapterFrom,
        chapterTo,
      };

      const result = await api.createRun({
        bookId,
        lensKey: selectedLens.key,
        lensVersion: selectedLens.version,
        scope,
        model: defaultModel,
      });

      onStarted(result.runId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '启动失败');
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="start-run-dialog">
      <h2>开始拆书分析</h2>

      <div className="form-field">
        <label>选择镜头</label>
        <select
          value={selectedLens ? `${selectedLens.key}:${selectedLens.version}` : ''}
          onChange={(e) => {
            const [key, version] = e.target.value.split(':');
            setSelectedLens({ key: key!, version: Number(version) });
          }}
        >
          {lenses.map((lens) => (
            <option key={`${lens.key}:${lens.version}`} value={`${lens.key}:${lens.version}`}>
              {lens.name} v{lens.version}
            </option>
          ))}
        </select>
      </div>

      <div className="form-field">
        <label>章节范围</label>
        <div className="chapter-range">
          <input
            type="number"
            min={1}
            value={chapterFrom}
            onChange={(e) => setChapterFrom(Number(e.target.value))}
          />
          <span>至</span>
          <input
            type="number"
            min={chapterFrom}
            value={chapterTo}
            onChange={(e) => setChapterTo(Number(e.target.value))}
          />
        </div>
      </div>

      <div className="form-field">
        <label>使用模型</label>
        <div className="model-display">
          {defaultModel ? `${defaultModel.sourceId} / ${defaultModel.modelId}` : '未配置默认模型'}
        </div>
      </div>

      {error && <div className="error-message">{error}</div>}

      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={starting}>
          取消
        </button>
        <button type="button" className="btn btn-primary" onClick={handleStart} disabled={starting || !selectedLens || !defaultModel}>
          {starting ? '启动中…' : '开始分析'}
        </button>
      </div>
    </div>
  );
}
