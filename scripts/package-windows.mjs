import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { Arch, build, Platform } from 'electron-builder';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('请在 Windows x64 + Node x64 环境构建安装包。');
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
const deploy = spawnSync(process.execPath, [pnpm, '--filter', '@inkframe/server', '--config.node-linker=hoisted', 'deploy', '--prod', '--legacy', coreDir], { cwd: root, stdio: 'inherit' });
if (deploy.error) throw deploy.error;
if (deploy.status !== 0) throw new Error('本地服务依赖部署失败。');
const fromDeployedDb = createRequire(join(coreDir, 'node_modules/@inkframe/db/package.json'));
const Database = fromDeployedDb('better-sqlite3');
new Database(':memory:').close();

for (const relative of ['apps/desktop/dist', 'apps/renderer/dist']) {
  cpSync(join(root, relative), join(appDir, relative), { recursive: true });
}
writeFileSync(join(appDir, 'package.json'), JSON.stringify({
  name: 'inkframe', version, main: 'apps/desktop/dist/main.js', description: manifest.description,
  author: 'asxiuxiu',
}));

const nodeLicense = join(stage, 'node-LICENSE.txt');
copyFileSync(join(dirname(process.execPath), 'LICENSE'), nodeLicense);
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
      { from: process.execPath, to: 'node.exe' },
      { from: nodeLicense, to: 'node-LICENSE.txt' },
      { from: join(root, 'skills/inkframe-model-config'), to: 'skills/inkframe-model-config' },
    ],
    afterPack: ({ appOutDir }) => {
      // Core runs outside Electron. Preserve its complete Node dependency tree.
      cpSync(coreDir, join(appOutDir, 'resources', 'core'), { recursive: true });
    },
    npmRebuild: false,
    executableName: 'InkFrame',
    win: { signAndEditExecutable: false },
    nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, artifactName: 'InkFrame-${version}-windows-x64.exe' },
  },
});
console.log(files.join('\n'));
