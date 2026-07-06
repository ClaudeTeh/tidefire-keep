import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PORT = 5199;
const URL = `http://localhost:${PORT}`;

console.log('Starting preview server...');
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  stdio: 'pipe',
});

await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('preview server timeout')), 15000);
  server.stdout.on('data', (d) => {
    if (String(d).includes('localhost')) {
      clearTimeout(t);
      resolve();
    }
  });
  server.on('exit', (c) => reject(new Error(`preview exited ${c}`)));
});

console.log('Running Lighthouse audit...');
const lh = spawn('npx', [
  'lighthouse',
  URL,
  '--chrome-flags=--headless',
  '--output=json',
  '--output-path=e2e/artifacts/lighthouse-report.json',
], { stdio: 'inherit' });

const code = await new Promise((resolve) => lh.on('exit', resolve));
server.kill();

if (code !== 0) {
  console.error(`Lighthouse exited with code ${code}`);
  process.exit(1);
}

const report = JSON.parse(readFileSync('e2e/artifacts/lighthouse-report.json', 'utf8'));
const categories = report.categories;
console.log('\n--- LIGHTHOUSE SCORES ---');
for (const cat of Object.keys(categories)) {
  const score = categories[cat].score * 10;
  console.log(`${categories[cat].title}: ${score.toFixed(1)}/10`);
}
