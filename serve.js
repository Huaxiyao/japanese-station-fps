/**
 * Local static server for JAPANESE STATION — TACTICAL FPS.
 *
 * Usage:
 *   node serve.js [port] [--open]
 *
 *   --open   launch the default browser once the socket is actually bound,
 *            so the page never loads before the server is listening
 *            (which would show ERR_CONNECTION_REFUSED).
 *
 * Also usable as a library: `require('./serve.js').start({ port, open })`.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.hdr': 'image/vnd.radiance',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
};

/** Open `url` in the user's default browser, fire-and-forget. */
function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      // `start` is a cmd builtin; the empty "" is the window title, which
      // must be present or start treats the URL as a title.
      spawn(`start "" "${url}"`, { shell: true, detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn(process.env.XDG_OPEN || 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
    return true;
  } catch (err) {
    console.warn('  (could not launch a browser automatically:', err.message + ')');
    return false;
  }
}

function start({ port = 3003, open = false, host = '127.0.0.1' } = {}) {
  const server = http.createServer((req, res) => {
    let urlPath;
    try {
      urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      res.writeHead(400); res.end('Bad request'); return;
    }
    if (urlPath === '/') urlPath = '/index.html';

    const filePath = path.join(ROOT, path.normalize(urlPath).replace(/^([/\\])+/, ''));
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403); res.end('Forbidden'); return;
    }

    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) {
        // Optional-asset probes are expected to miss in the procedural build.
        // Answering with a body (rather than Chrome's default error page)
        // keeps the console quiet and lets AssetManager fall back silently.
        if (/\.(glb|gltf|hdr|wav|mp3|png|jpg)$/i.test(urlPath)) {
          res.writeHead(404, { 'Access-Control-Allow-Origin': '*', 'Content-Length': '0' });
          res.end('');
          return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Not Found: ' + urlPath);
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Content-Length': stat.size,
      });
      fs.createReadStream(filePath).pipe(res);
    });
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`  Port ${port} is already in use. Try:  node serve.js ${port + 1} --open`);
    } else {
      console.error('  Server error:', err.message);
    }
    process.exitCode = 1;
  });

  server.listen(port, host, () => {
    const url = `http://localhost:${port}/`;
    console.log('');
    console.log('  JAPANESE STATION - TACTICAL FPS');
    console.log('  ---------------------------------');
    console.log(`  Serving  ${ROOT}`);
    console.log(`  Open     ${url}`);
    console.log('');
    console.log('  Press Ctrl+C to stop.');
    console.log('');
    if (open) setTimeout(() => openBrowser(url), 250);
  });

  return server;
}

/* Run directly (not when required as a library). */
if (require.main === module) {
  const argv = process.argv.slice(2);
  let port = Number(process.env.PORT) || 3003;
  let open = false;

  for (const a of argv) {
    if (a === '--open' || a === '-o') open = true;
    else if (/^\d+$/.test(a)) port = Number(a);
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`  Invalid port: ${port}`);
    process.exit(1);
  }

  start({ port, open });
}

module.exports = { start, openBrowser };
