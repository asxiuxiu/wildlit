import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { Arch, build, Platform } from 'electron-builder';

const requested = process.argv[2] ?? (process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : null);
if (requested !== 'windows' && requested !== 'mac') {
  throw new Error('用法：node scripts/package-desktop.mjs <windows|mac>');
}
if (requested === 'windows' && (process.platform !== 'win32' || process.arch !== 'x64')) {
  throw new Error('Windows x64 安装包必须在 Windows x64 + Node x64 环境构建。');
}
if (requested === 'mac' && process.platform !== 'darwin') {
  throw new Error('macOS 安装包必须在 macOS 环境构建。');
}

const preview = requested === 'mac' && process.argv.includes('--local-preview');
const signed = !preview && process.env.INKFRAME_SIGNED_RELEASE === '1';
const publisher = process.env.INKFRAME_PUBLISHER?.trim();
const targetArch = process.arch === 'arm64' ? 'arm64' : 'x64';
if (signed && requested === 'windows' && (!publisher || !process.env.WIN_CSC_LINK || !process.env.WIN_CSC_KEY_PASSWORD)) {
  throw new Error('Windows 正式版必须提供签名证书、密码和完整发布者主体。');
}
if (signed && requested === 'mac' && (!publisher || !process.env.CSC_LINK || !process.env.CSC_KEY_PASSWORD)) {
  throw new Error('macOS 正式版必须提供 Developer ID 签名证书、密码和发布者主体。');
}

const root = resolve(import.meta.dirname, '..');
const output = preview ? join(root, 'release', 'wildlit-preview') : join(root, 'release');
mkdirSync(output, { recursive: true });
const stage = mkdtempSync(join(output, 'stage-'));
const appDir = join(stage, 'app');
const coreDir = join(stage, 'core');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = process.env.INKFRAME_RELEASE_VERSION ?? manifest.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('版本号必须是 MAJOR.MINOR.PATCH。');

// 用 hoisted 部署生成固定的核心依赖树。better-sqlite3 随包提供各平台预编译版本。
const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error('请通过 pnpm 运行打包脚本。');
const updaterDir = join(stage, 'updater');
function deployProduction(name, dir) {
  const env = { ...process.env };
  delete env.WIN_CSC_LINK;
  delete env.WIN_CSC_KEY_PASSWORD;
  delete env.CSC_LINK;
  delete env.CSC_KEY_PASSWORD;
  const deploy = spawnSync(process.execPath, [
    pnpm, '--filter', name, '--config.node-linker=hoisted', 'deploy', '--prod', '--legacy', dir,
  ], { env, cwd: root, stdio: 'inherit' });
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
  name: preview ? 'wildlit-preview' : 'inkframe',
  version,
  main: 'apps/desktop/dist/main.js',
  description: manifest.description,
  author: 'asxiuxiu',
  inkframePublisher: signed ? publisher : undefined,
}));

function nodeLicense() {
  const files = [
    join(dirname(process.execPath), 'LICENSE'),
    resolve(dirname(process.execPath), '..', 'LICENSE'),
  ];
  const found = files.find((file) => existsSync(file));
  if (!found) throw new Error('找不到构建所用 Node 的 LICENSE。');
  const target = join(stage, 'node-LICENSE.txt');
  copyFileSync(found, target);
  return target;
}

const platform = requested === 'windows'
  ? Platform.WINDOWS.createTarget(['nsis'], Arch.x64)
  : Platform.MAC.createTarget(preview ? ['dir'] : ['dmg', 'zip'], targetArch === 'arm64' ? Arch.arm64 : Arch.x64);
const bundleIcon = requested === 'windows'
  ? join(root, 'apps/desktop/assets/inkframe.ico')
  : join(root, 'apps/desktop/assets/inkframe.icns');
const windowIcon = requested === 'windows' ? bundleIcon : join(root, 'apps/desktop/assets/inkframe.png');
const nodeName = requested === 'windows' ? 'node.exe' : 'node';
const artifactNames = requested === 'windows'
  ? { nsis: 'InkFrame-${version}-windows-${arch}.${ext}' }
  : {
      dmg: 'InkFrame-${version}-mac-${arch}.${ext}',
      zip: 'InkFrame-${version}-mac-${arch}.${ext}',
    };
const electronBinary = createRequire(import.meta.url)('electron');
const electronDist = requested === 'windows'
  ? dirname(electronBinary)
  : resolve(dirname(electronBinary), '..', '..', '..');

const files = await build({
  targets: platform,
  publish: 'never',
  config: {
    appId: preview ? 'io.github.asxiuxiu.wildlit.preview' : 'io.github.asxiuxiu.inkframe',
    productName: preview ? '象外 WILDLIT 预览版' : '墨构 INKFRAME',
    electronVersion: manifest.devDependencies.electron,
    electronDist,
    directories: { app: appDir, output },
    files: ['apps/desktop/dist/*.js', 'apps/renderer/dist/**/*'],
    extraResources: [
      { from: windowIcon, to: requested === 'windows' ? 'inkframe.ico' : 'inkframe.png' },
      { from: process.execPath, to: nodeName },
      { from: nodeLicense(), to: 'node-LICENSE.txt' },
      { from: join(root, 'skills/inkframe-model-config'), to: 'skills/inkframe-model-config' },
    ],
    afterPack: ({ appOutDir }) => {
      const resources = requested === 'windows'
        ? join(appOutDir, 'resources')
        : join(appOutDir, readdirSync(appOutDir).find(name => name.endsWith('.app')), 'Contents', 'Resources');
      if (signed) cpSync(join(updaterDir, 'node_modules'), join(resources, 'updater/node_modules'), { recursive: true });
      cpSync(coreDir, join(resources, 'core'), { recursive: true });
      if (requested === 'mac') chmodSync(join(resources, nodeName), 0o755);
    },
    npmRebuild: false,
    executableName: preview ? 'WildlitPreview' : 'InkFrame',
    forceCodeSigning: signed,
    publish: signed ? [{ provider: 'github', owner: 'asxiuxiu', repo: 'inkframe', releaseType: 'release' }] : null,
    ...(requested === 'windows' ? {
      win: { icon: bundleIcon, signExecutable: signed, ...(signed ? { verifyUpdateCodeSignature: true, signtoolOptions: { publisherName: publisher } } : {}) },
      nsis: {
        installerIcon: bundleIcon,
        uninstallerIcon: bundleIcon,
        oneClick: false,
        perMachine: false,
        allowToChangeInstallationDirectory: true,
        artifactName: artifactNames.nsis,
      },
    } : {
      mac: {
        icon: bundleIcon,
        extendInfo: { CFBundleDisplayName: preview ? '象外 WILDLIT 预览版' : '象外 WILDLIT' },
        category: 'public.app-category.productivity',
        identity: signed ? undefined : null,
        hardenedRuntime: signed,
        gatekeeperAssess: false,
        notarize: signed,
        target: preview ? ['dir'] : ['dmg', 'zip'],
      },
      dmg: { title: '象外 WILDLIT ${version}', artifactName: artifactNames.dmg },
      artifactName: artifactNames.zip,
    }),
  },
});

if (signed) {
  const yaml = createRequire(join(updaterDir, 'node_modules/electron-updater/package.json'))('js-yaml');
  const updateConfig = yaml.load(readFileSync(join(output, requested === 'windows' ? 'win-unpacked/resources/app-update.yml' : `mac${targetArch === 'arm64' ? '-arm64' : ''}/墨构 INKFRAME.app/Contents/Resources/app-update.yml`), 'utf8'));
  const metadataName = requested === 'windows' ? 'latest.yml' : 'latest-mac.yml';
  const metadata = yaml.load(readFileSync(join(output, metadataName), 'utf8'));
  const artifact = requested === 'windows'
    ? `InkFrame-${version}-windows-x64.exe`
    : `InkFrame-${version}-mac-${targetArch}.zip`;
  const digest = createHash('sha512').update(readFileSync(join(output, artifact))).digest('base64');
  const file = metadata.files?.find((entry) => entry.url === artifact);
  const publisherMatches = requested === 'windows' ? [updateConfig.publisherName].flat().includes(publisher) : true;
  if (!publisherMatches || updateConfig.provider !== 'github'
    || updateConfig.owner !== 'asxiuxiu' || updateConfig.repo !== 'inkframe' || metadata.version !== version
    || !file || file.sha512 !== digest) {
    throw new Error('发布配置、安装包或更新清单不匹配。');
  }
}
console.log(files.join('\n'));
