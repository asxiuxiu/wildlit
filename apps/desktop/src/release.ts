export type ReleasePlatform = 'win32' | 'darwin';
export type ReleaseArch = 'x64' | 'arm64';

export function downloadAssetName(version: string, platform: ReleasePlatform, arch: ReleaseArch) {
  return platform === 'win32'
    ? `InkFrame-${version}-windows-x64.exe`
    : `InkFrame-${version}-mac-${arch}.dmg`;
}

export function updateAssetName(version: string, platform: ReleasePlatform, arch: ReleaseArch) {
  return platform === 'win32'
    ? `InkFrame-${version}-windows-x64.exe`
    : `InkFrame-${version}-mac-${arch}.zip`;
}

/** 只接受发布工作流生成的稳定版和与当前平台、架构完全对应的资产。 */
export function desktopRelease(data: unknown, platform: NodeJS.Platform, arch: string) {
  if (platform !== 'win32' && platform !== 'darwin') return null;
  const release = data as { tag_name?: unknown; assets?: unknown; draft?: boolean; prerelease?: boolean } | null;
  const tag = release?.tag_name;
  if (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(tag) || release?.draft || release?.prerelease) return null;
  const version = tag.slice(1);
  const releaseArch: ReleaseArch = arch === 'arm64' ? 'arm64' : 'x64';
  const name = downloadAssetName(version, platform, releaseArch);
  const url = `https://github.com/asxiuxiu/inkframe/releases/download/${tag}/${name}`;
  if (!Array.isArray(release?.assets) || !release.assets.some(asset => asset?.name === name && asset.browser_download_url === url)) return null;
  return { version, url };
}
