import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Only used during art authoring. Released packages already contain the final
// WebPs and can be validated and rebuilt without a browser.
export async function renderCanvas(draw, input) {
  const executable = [process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium', '/usr/bin/google-chrome'].find(name => name && existsSync(name));
  if (!executable) throw new Error('Set CHROME_PATH to the Chrome executable');
  const profile = await mkdtemp(path.join(tmpdir(), 'rpgmap-art-'));
  const { promise, resolve, reject } = Promise.withResolvers();
  const server = createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' });
      response.end(`<!doctype html><script>
        const send = data => fetch('/result', { method:'POST', body: JSON.stringify(data) });
        Promise.resolve().then(() => (${draw})(${JSON.stringify(input).replaceAll('<', '\\u003c')}))
          .then(result => send({result}), error => send({error:String(error.stack || error)}));
      </script>`);
    } else if (request.url === '/result' && request.method === 'POST') {
      try {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        response.end('OK');
        if (data.error) reject(new Error(data.error));
        else resolve(data.result);
      } catch (error) { response.end(); reject(error); }
    } else { response.writeHead(404); response.end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const chrome = spawn(executable, ['--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-extensions', '--user-data-dir=' + profile,
    'http://127.0.0.1:' + server.address().port], { windowsHide: true, stdio: 'ignore' });
  chrome.once('error', reject);
  const stopped = new Promise(done => chrome.once('close', code => {
    reject(new Error('Browser exited with code ' + code)); done();
  }));
  const timeout = setTimeout(() => reject(new Error('Art rendering timed out')), 90000);
  try { return await promise; }
  finally {
    clearTimeout(timeout);
    server.close();
    chrome.kill();
    await stopped;
    await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
}

export async function drawMapPreview({ svg, assets }) {
  const image = new Image();
  const text = svg.replace(/href="([^"]+)"/g, (source, name) =>
    assets[name] ? 'href="data:image/webp;base64,' + assets[name] + '"' : source);
  image.src = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 1500;
  canvas.height = 1050;
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png').split(',')[1];
}
