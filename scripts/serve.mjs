import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const portIndex = args.indexOf('--port');
const hostIndex = args.indexOf('--host');
const port = Number(portIndex >= 0 ? args[portIndex + 1] : process.env.PORT || 4173);
const host = hostIndex >= 0 ? args[hostIndex + 1] : '127.0.0.1';
if (!Number.isInteger(port) || port < 1 || port > 65535 || !host) {
  process.stderr.write('Usage: npm run dev -- --port 4173 --host 127.0.0.1\n');
  process.exit(1);
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function outsideRoot(file) {
  const relative = path.relative(root, file);
  return relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative);
}

const server = http.createServer(async (request, response) => {
  const end = (status, message, extra = {}) => {
    response.writeHead(status, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    });
    response.end(request.method === 'HEAD' ? undefined : message);
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    end(405, 'Method not allowed', { Allow: 'GET, HEAD' });
    return;
  }
  let requestedPath;
  try {
    requestedPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (requestedPath.includes('\0') || requestedPath.split('/').some((part) => part.startsWith('.'))) {
      end(403, 'Forbidden');
      return;
    }
  } catch {
    end(400, 'Invalid URL');
    return;
  }
  let file = path.resolve(root, '.' + requestedPath);
  if (outsideRoot(file)) {
    end(403, 'Forbidden');
    return;
  }
  try {
    let details = await stat(file);
    if (details.isDirectory()) {
      file = path.join(file, 'index.html');
      details = await stat(file);
    }
    file = await realpath(file);
    if (outsideRoot(file) || !details.isFile()) {
      end(403, 'Forbidden');
      return;
    }
    response.writeHead(200, {
      'Content-Type': mimeTypes[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': details.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method === 'HEAD') response.end();
    else {
      const stream = createReadStream(file);
      stream.on('error', () => response.destroy());
      stream.pipe(response);
    }
  } catch (error) {
    end(error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : 500,
      error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 'Not found' : 'Unable to read the requested file');
  }
});

server.on('error', (error) => {
  process.stderr.write(`Preview server failed: ${error.message}\n`);
  process.exitCode = 1;
});
server.listen(port, host, () => process.stdout.write(`ARRANGIA preview: http://${host}:${port}\n`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
