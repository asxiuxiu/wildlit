import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { listenLocal } from '../packages/server/src/listen';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';

const electronPath = require('electron') as unknown as string;

const repoRoot = resolve(__dirname, '..');
const mainPath = join(repoRoot, 'apps', 'desktop', 'dist', 'main.js');
const shots = join(repoRoot, 'e2e', '.artifacts', 'shots');

function launch(dataDir: string): Promise<ElectronApplication> {
  return electron.launch({
    executablePath: electronPath,
    args: [mainPath],
    env: {
      ...process.env,
      INKFRAME_DATA_DIR: dataDir,
      INKFRAME_USER_DATA: join(dataDir, 'profile'),
    },
  });
}

test('模型来源：配置 UI 与 samplegw 预设', async () => {
  mkdirSync(shots, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-e2e-'));
  let finish: (() => void) | undefined;
  const server = createServer((_req, res) => {
    finish = () => res.writeHead(401, { 'Content-Type': 'application/json' }).end('{}');
  });
  const baseUrl = 'http://127.0.0.1:' + await listenLocal(server) + '/v1';
  let instance: ElectronApplication | undefined;
  try {
    await checkPreset();
  } finally {
    server.closeAllConnections();
    server.close();
    await instance?.close();
    rmSync(dataDir, { recursive:true, force:true, maxRetries:8 });
  }

  async function checkPreset() {

    // 预置 samplegw 个人预设
    const presetsPath = join(dataDir, 'presets.json');
    writeFileSync(presetsPath, JSON.stringify([
      {
        key: 'samplegw',
        label: 'SampleGW (本地测试)',
        protocol: 'openai-chat',
        baseUrl,
        models: [
          { id: 'deepseek-v4.1-flash', displayName: 'DeepSeek v4.1 Flash', contextWindow: 128000 },
        ],
      },
    ], null, 2));

    const app = await launch(dataDir);
    instance = app;
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await app.evaluate(({ BrowserWindow }) => {
      const target = BrowserWindow.getAllWindows()[0];
      target?.setSize(1280, 900);
      target?.webContents.setZoomFactor(1);
    });

    // 进入设置页
    await win.getByRole('button', { name: '数据与设置' }).click();
    await expect(win.getByRole('heading', { name: '模型来源', exact: true })).toBeVisible();
    await win.getByText('查看指令及本机路径').click();
    const prompt = await win.getByLabel('Agent 指令').inputValue();
    expect(prompt).toContain(join(repoRoot, 'skills', 'inkframe-model-config', 'SKILL.md'));
    expect(prompt).toContain(`--dir "${dataDir}"`);
    await win.getByText('查看指令及本机路径').click();
    await win.getByRole('button', { name: '重新读取配置' }).click();
    await expect(win.getByText(/已重新读取，当前共/)).toBeVisible();
    await win.screenshot({ path: join(shots, 's1-01-settings.png') });

    // 点击 samplegw 预设，应直接打开配置表单
    await expect(win.getByText('SampleGW (本地测试)')).toBeVisible();
    await win.screenshot({ path: join(shots, 's1-02-presets.png') });

    // 选择 samplegw 预设
    await win.getByText('SampleGW (本地测试)').click();
    await expect(win.getByRole('dialog', { name: '配置模型来源' })).toBeVisible();
    await expect(win.getByText('配置 SampleGW (本地测试)')).toBeVisible();
    await expect(win.getByText('只需填入 API Key，其他已预填')).toBeVisible();
    await win.screenshot({ path: join(shots, 's1-03-samplegw-form.png') });

    // 验证高级选项默认折叠
    await expect(win.getByText('显示高级选项（协议、地址）')).toBeVisible();
    await expect(win.locator('select')).toHaveCount(0);

    // 展开高级选项
    await win.getByText('显示高级选项（协议、地址）').click();
    await expect(win.locator('select')).toBeVisible();
    await expect(win.locator('input.mono')).toHaveValue(baseUrl);
    await win.screenshot({ path: join(shots, 's1-04-advanced.png') });

    // 验证模型列表显示
    await expect(win.getByText('DeepSeek v4.1 Flash')).toBeVisible();
    await expect(win.getByText('deepseek-v4.1-flash')).toBeVisible();

    // 填入 API Key（测试用假 key）
    await win.locator('input[type="password"]').fill('sk-test-samplegw-key-12345');
    await win.screenshot({ path: join(shots, 's1-05-with-key.png') });

    // 收到本机模拟请求后返回认证失败，避免发送到外部服务或依赖固定等待时间。
    await win.getByRole('button', { name: '保存并测试' }).click();
    await expect(win.getByText('测试中…')).toBeVisible();
    await expect.poll(() => !!finish).toBe(true);
    finish!();
    await expect(win.getByRole('dialog').locator('.error-box')).toContainText('AUTH_401');
    await expect(win.getByRole('button', { name: '保存并测试' })).toBeEnabled();
    await win.screenshot({ path: join(shots, 's1-06-test-result.png') });

  }
});

test('内置 Skill 写入本机配置后可直接刷新来源和默认模型', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-skill-'));
  const app = await launch(dataDir);
  try {
    const win = await app.firstWindow();
    await win.getByRole('button', { name: '数据与设置' }).click();
    await expect(win.getByRole('heading', { name: '还没有模型来源' })).toBeVisible();
    execFileSync(process.execPath, [
      join(repoRoot, 'skills', 'inkframe-model-config', 'scripts', 'inkframe-models.mjs'),
      'apply', '--dir', dataDir, '--preset', 'localtest', '--label', 'Local Test',
      '--base-url', 'http://127.0.0.1:1234/v1', '--key', 'fake-local-key',
      '--models', 'local-model,Local Model,128000', '--model', 'local-model', '--no-verify',
    ]);
    await win.getByRole('button', { name: '重新读取配置' }).click();
    await expect(win.locator('.source-name')).toHaveText('Local Test');
    await expect(win.getByRole('combobox', { name: '来源 / 模型' })).toHaveValue('dev:localtest::local-model');
  } finally {
    await app.close();
  }
});
