import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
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

test('S1：模型来源配置 UI 与 samplegw 预设', async () => {
  mkdirSync(shots, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), 'inkframe-e2e-'));

  // 预置 samplegw 个人预设
  const presetsPath = join(dataDir, 'presets.json');
  writeFileSync(presetsPath, JSON.stringify([
    {
      key: 'samplegw',
      label: 'SampleGW (本地测试)',
      protocol: 'openai-chat',
      baseUrl: 'https://gateway.example.com/v1',
      models: [
        { id: 'deepseek-v4.1-flash', displayName: 'DeepSeek v4.1 Flash', contextWindow: 128000 },
      ],
    },
  ], null, 2));

  const app = await launch(dataDir);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await app.evaluate(({ BrowserWindow }) => {
    const target = BrowserWindow.getAllWindows()[0];
    target?.setSize(1280, 900);
    target?.webContents.setZoomFactor(1);
  });

  // 进入设置页
  await win.getByRole('button', { name: '设置' }).click();
  await expect(win.getByRole('heading', { name: '模型来源', exact: true })).toBeVisible();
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
  await expect(win.locator('input.mono')).toHaveValue('https://gateway.example.com/v1');
  await win.screenshot({ path: join(shots, 's1-04-advanced.png') });

  // 验证模型列表显示
  await expect(win.getByText('DeepSeek v4.1 Flash')).toBeVisible();
  await expect(win.getByText('deepseek-v4.1-flash')).toBeVisible();

  // 填入 API Key（测试用假 key）
  await win.locator('input[type="password"]').fill('sk-test-samplegw-key-12345');
  await win.screenshot({ path: join(shots, 's1-05-with-key.png') });

  // 点击保存并测试（会失败，因为 key 是假的，但验证流程）
  await win.getByRole('button', { name: '保存并测试' }).click();
  await expect(win.getByText('测试中…')).toBeVisible();
  await win.waitForTimeout(3000);
  await win.screenshot({ path: join(shots, 's1-06-test-result.png') });

  await app.close();
});
