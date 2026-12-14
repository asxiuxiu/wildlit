// pnpm exec electron scripts/build-icons.cjs
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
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
  for (const size of [...sizes, 512]) {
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
    if (size === 512) {
      writeFileSync(join(output, 'inkframe.png'), png);
      break;
    }
    const entry = 6 + 16 * sizes.indexOf(size);
    header[entry] = header[entry + 1] = size % 256;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    parts.push(png);
    offset += png.length;
  }
  writeFileSync(join(output, 'inkframe.ico'), Buffer.concat(parts));
  app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
