// pnpm exec electron scripts/build-icons.cjs
const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  const svg = readFileSync(join(__dirname, '../site/inkframe.svg')).toString('base64');
  const output = join(__dirname, '../apps/desktop/assets');
  await window.loadURL('data:text/html,<canvas></canvas>');
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  const parts = [header];
  let offset = header.length;
  const rendered = new Map();
  for (const size of [...sizes, 512, 1024]) {
    const data = await window.webContents.executeJavaScript(`(async () => {
      const image = new Image();
      image.src = "data:image/svg+xml;base64,${svg}";
      await image.decode();
      const canvas = document.querySelector('canvas');
      canvas.width = canvas.height = ${size};
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL().split(',')[1];
    })()`);
    const png = Buffer.from(data, 'base64');
    rendered.set(size, png);
    if (!sizes.includes(size)) continue;
    const entry = 6 + 16 * sizes.indexOf(size);
    header[entry] = header[entry + 1] = size % 256;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    parts.push(png);
    offset += png.length;
  }
  writeFileSync(join(output, 'inkframe.png'), rendered.get(1024));
  writeFileSync(join(output, 'inkframe.ico'), Buffer.concat(parts));
  if (process.platform === 'darwin') {
    const staging = mkdtempSync(join(tmpdir(), 'inkframe-icons-'));
    const iconset = join(staging, 'inkframe.iconset');
    mkdirSync(iconset);
    try {
      const files = [
        ['icon_16x16.png', 16], ['icon_16x16@2x.png', 32],
        ['icon_32x32.png', 32], ['icon_32x32@2x.png', 64],
        ['icon_128x128.png', 128], ['icon_128x128@2x.png', 256],
        ['icon_256x256.png', 256], ['icon_256x256@2x.png', 512],
        ['icon_512x512.png', 512], ['icon_512x512@2x.png', 1024],
      ];
      for (const [name, size] of files) writeFileSync(join(iconset, name), rendered.get(size));
      execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(output, 'inkframe.icns')]);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
