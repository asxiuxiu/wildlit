import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from '@playwright/test';

const root = resolve(import.meta.dirname, '..');

function packagedExecutable() {
  if (process.env.INKFRAME_PACKAGED_EXE) return process.env.INKFRAME_PACKAGED_EXE;
  if (process.platform === 'win32') return join(root, 'release', 'win-unpacked', 'InkFrame.exe');
  if (process.platform === 'darwin') {
    const application = readdirSync(join(root, 'release', 'mac')).find(name => name.endsWith('.app'));
    if (!application) throw new Error('release/mac 下没有应用包。');
    const bundle = join(root, 'release', 'mac', application);
    const executable = execFileSync('plutil', [
      '-extract', 'CFBundleExecutable', 'raw', '-o', '-', join(bundle, 'Contents', 'Info.plist'),
    ], { encoding: 'utf8' }).trim();
    return join(bundle, 'Contents', 'MacOS', executable);
  }
  throw new Error('当前平台没有桌面冒烟脚本。');
}

const base = mkdtempSync(join(tmpdir(), 'inkframe-package-check-'));
const application = await electron.launch({
  executablePath: packagedExecutable(),
  env: {
    ...process.env,
    INKFRAME_USER_DATA: join(base, 'profile'),
    INKFRAME_DATA_DIR: join(base, 'data'),
    INKFRAME_CONFIG_DIR: join(base, 'models'),
    INKFRAME_E2E_FIXTURE: join(root, 'fixtures', 'synthetic', 'utf8-5ch.txt'),
    INKFRAME_BACKGROUND_WINDOW: '1',
  },
});
try {
  const page = await application.firstWindow({ timeout: 30_000 });
  const button = name => page.getByRole('button',{name,exact:true});
  const input = page.getByLabel('写下想法',{exact:true});
  await expect(input).toBeVisible();
  await expect.poll(() => page.locator('.brand img').evaluate(image=>image.naturalWidth)).toBeGreaterThan(0);
  await expect(button('展开构思')).toHaveCount(0);
  await input.fill('列车驶过，站台上只剩下一把干伞。');
  await button('只记下').click();
  await button('展开构思').click();
  await button('视频构思').click();
  await expect(button('构思稿')).toBeVisible();
  await button('灵感脉络').click();
  await expect(page.getByText(/只剩下一把干伞/).last()).toBeVisible();
  await button('书库').click();
  if (process.env.INKFRAME_SIGNED_RELEASE === '1') {
    const state = await page.evaluate(() => window.inkframe.updates());
    if (state?.mode !== 'manual' || state.phase !== 'idle') throw new Error('正式版更新服务未正确加载。');
  } else {
    const state = await page.evaluate(() => window.inkframe.updates());
    if (state !== null) throw new Error('未签名预览包不应启用自动安装。');
  }
  await page.getByTestId('import-book').click();
  await page.getByTestId('choose-file').click();
  await page.getByTestId('wizard-next').click();
  await page.getByTestId('wizard-confirm').click();
  await expect(page.getByTestId('chapter-title')).toHaveText('第1章 夜行');
  await page.getByTestId('reader-analyze').click();
  await page.getByTestId('analysis-empty').getByRole('button', { name: '开始分析' }).click();
  await expect(page.getByText('黄金三章', { exact: true })).toBeVisible();
  if (readFileSync(join(base, 'data', 'inkframe.db')).length === 0) throw new Error('工作区数据库为空。');
  console.log('安装包冒烟检查通过。已验证本地服务、离线记录、视频构思与灵感脉络、TXT 导入及拆书入口。');
} finally {
  await application.close();
}
