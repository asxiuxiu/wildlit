import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { Arch, build, Platform } from 'electron-builder';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('请在 Windows x64 + Node x64 环境构建安装包。');
}

const signed = process.env.INKFRAME_SIGNED_RELEASE === '1';
const publisher = process.env.INKFRAME_PUBLISHER?.trim();
if (signed && (!publisher || !process.env.WIN_CSC_LINK || !process.env.WIN_CSC_KEY_PASSWORD)) {
  throw new Error('正式版必须提供 Windows 签名证书、密码和完整发布者主体。');
}
const root = resolve(import.meta.dirname, '..');
const output = join(root, 'release');
mkdirSync(output, { recursive: true });
const stage = mkdtempSync(join(output, 'stage-'));
const appDir = join(stage, 'app');
const coreDir = join(stage, 'core');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = process.env.INKFRAME_RELEASE_VERSION ?? manifest.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('版本号必须是 MAJOR.MINOR.PATCH。');

// 用 hoisted 部署生成便携的依赖树，原生 SQLite 扩展仍由构建所用 Node 加载。
const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error('请通过 pnpm 运行打包脚本。');
const updaterDir = join(stage, 'updater');
function deployProduction(name, dir) {
  const env = { ...process.env };
  delete env.WIN_CSC_LINK;
  delete env.WIN_CSC_KEY_PASSWORD;
  const deploy = spawnSync(process.execPath, [pnpm, '--filter', name, '--config.node-linker=hoisted', 'deploy', '--prod', '--legacy', dir], { env, cwd: root, stdio: 'inherit' });
  if (deploy.error) throw deploy.error;
  if (deploy.status !== 0) throw new Error(`${name} 依赖部署失败。`);
}
deployProduction('@inkframe/server', coreDir);
if (signed) deployProduction('@inkframe/desktop', updaterDir);
const fromDeployedDb = createRequire(join(coreDir, 'node_modules/@inkframe/db/package.json'));
const Database = fromDeployedDb('better-sqlite3');
new Database(':memory:').close();

for (const relative of ['apps/desktop/dist', 'apps/renderer/dist']) {
  cpSync(join(root, relative), join(appDir, relative), { recursive: true });
}
writeFileSync(join(appDir, 'package.json'), JSON.stringify({
  name: 'inkframe', version, main: 'apps/desktop/dist/main.js', description: manifest.description,
  author: 'asxiuxiu', inkframePublisher: signed ? publisher : undefined,
}));

const nodeLicense = join(stage, 'node-LICENSE.txt');
copyFileSync(join(dirname(process.execPath), 'LICENSE'), nodeLicense);
const icon = join(root, 'apps/desktop/assets/inkframe.ico');
const files = await build({
  targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
  publish: 'never',
  config: {
    appId: 'io.github.asxiuxiu.inkframe',
    productName: '墨构 INKFRAME',
    electronVersion: manifest.devDependencies.electron,
    electronDist: dirname(createRequire(import.meta.url)('electron')),
    directories: { app: appDir, output },
    files: ['apps/desktop/dist/*.js', 'apps/renderer/dist/**/*'],
    extraResources: [
      { from: icon, to: 'inkframe.ico' },
      { from: process.execPath, to: 'node.exe' },
      { from: nodeLicense, to: 'node-LICENSE.txt' },
      { from: join(root, 'skills/inkframe-model-config'), to: 'skills/inkframe-model-config' },
    ],
    afterPack: ({ appOutDir }) => {
      // Core runs outside Electron. Preserve its complete Node dependency tree.
      if (signed) cpSync(join(updaterDir, 'node_modules'), join(appOutDir, 'resources/updater/node_modules'), { recursive: true });
      cpSync(coreDir, join(appOutDir, 'resources', 'core'), { recursive: true });
    },
    npmRebuild: false,
    executableName: 'InkFrame',
    forceCodeSigning: signed,
    publish: signed ? [{ provider: 'github', owner: 'asxiuxiu', repo: 'inkframe', releaseType: 'release' }] : null,
    win: { icon, signExecutable: signed, ...(signed ? { verifyUpdateCodeSignature: true, signtoolOptions: { publisherName: publisher } } : {}) },
    nsis: { installerIcon: icon, uninstallerIcon: icon, oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, artifactName: 'InkFrame-${version}-windows-x64.exe' },
  },
});
if (signed) {
  const yaml = createRequire(join(updaterDir, 'node_modules/electron-updater/package.json'))('js-yaml');
  const config = yaml.load(readFileSync(join(output, 'win-unpacked/resources/app-update.yml'), 'utf8'));
  const latest = yaml.load(readFileSync(join(output, 'latest.yml'), 'utf8'));
  const name = `InkFrame-${version}-windows-x64.exe`;
  const digest = createHash('sha512').update(readFileSync(join(output, name))).digest('base64');
  if (![config.publisherName].flat().includes(publisher) || config.provider !== 'github'
    || config.owner !== 'asxiuxiu' || config.repo !== 'inkframe' || latest.version !== version
    || latest.files?.length !== 1 || latest.files[0].url !== name || latest.files[0].sha512 !== digest
    || !readFileSync(join(output, name + '.blockmap')).length) throw new Error('发布配置、安装包或更新清单不匹配。');
}
console.log(files.join('\n'));
