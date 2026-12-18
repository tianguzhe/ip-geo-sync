import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const { version } = JSON.parse(readFileSync('manifest.json', 'utf8'));
const files = ['manifest.json', 'background.js', 'popup.html', 'popup.js', 'leaflet.css', 'leaflet.js'];
for (const dir of ['background', 'content', 'webrtc', 'icons', 'images']) {
  const suffix = ['icons', 'images'].includes(dir) ? '.png' : '.js';
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(suffix)) files.push(dir + '/' + entry.name);
  }
}
mkdirSync('dist', { recursive: true });
const temp = 'dist/.build-' + process.pid + '.zip';
const output = 'dist/IP-Geo-Sync-' + version + '.zip';
execFileSync('zip', ['-qX', temp, ...files.sort()]);
execFileSync('unzip', ['-tq', temp]);
renameSync(temp, output);
console.log(output);
