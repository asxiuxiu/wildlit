import { describe, expect, it } from 'vitest';
import { desktopRelease, downloadAssetName, updateAssetName } from '../src/release';

function release(platform: 'win32' | 'darwin', arch: 'x64' | 'arm64') {
  const name = downloadAssetName('1.2.3', platform, arch);
  return {
    tag_name: 'v1.2.3',
    draft: false,
    prerelease: false,
    assets: [{
      name,
      browser_download_url: `https://github.com/asxiuxiu/inkframe/releases/download/v1.2.3/${name}`,
    }],
  };
}

describe('desktop release assets', () => {
  it('uses the Windows installer and download URL', () => {
    expect(desktopRelease(release('win32', 'x64'), 'win32', 'x64')).toEqual({
      version: '1.2.3',
      url: 'https://github.com/asxiuxiu/inkframe/releases/download/v1.2.3/InkFrame-1.2.3-windows-x64.exe',
    });
  });

  it('uses the matching macOS disk image for the running architecture', () => {
    expect(desktopRelease(release('darwin', 'arm64'), 'darwin', 'arm64')).toEqual({
      version: '1.2.3',
      url: 'https://github.com/asxiuxiu/inkframe/releases/download/v1.2.3/InkFrame-1.2.3-mac-arm64.dmg',
    });
    expect(updateAssetName('1.2.3', 'darwin', 'arm64')).toBe('InkFrame-1.2.3-mac-arm64.zip');
  });

  it('rejects preview releases, mismatched architectures and unsupported platforms', () => {
    expect(desktopRelease({ ...release('darwin', 'x64'), prerelease: true }, 'darwin', 'x64')).toBeNull();
    expect(desktopRelease(release('darwin', 'arm64'), 'darwin', 'x64')).toBeNull();
    expect(desktopRelease(release('win32', 'x64'), 'linux', 'x64')).toBeNull();
  });
});
