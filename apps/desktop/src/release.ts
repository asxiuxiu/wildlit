/** 只接受发布工作流生成的稳定版和与标签完全对应的安装包。 */
export function windowsRelease(data: unknown) {
  const release = data as { tag_name?: unknown; assets?: unknown; draft?: boolean; prerelease?: boolean } | null;
  const tag = release?.tag_name;
  if (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(tag) || release?.draft || release?.prerelease) return null;
  const version = tag.slice(1);
  const name = `InkFrame-${version}-windows-x64.exe`;
  const url = `https://github.com/asxiuxiu/inkframe/releases/download/${tag}/${name}`;
  if (!Array.isArray(release?.assets) || !release.assets.some(asset => asset?.name === name && asset.browser_download_url === url)) return null;
  return { version, url };
}
