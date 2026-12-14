import { readFile, mkdir, writeFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mimeTypes = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};
const embeddedAssets = new Map();
let scriptCount = 0;
let stylesheetCount = 0;

function attr(attributes, name) {
  const match = attributes.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'i'));
  return match?.[2];
}

function insideRoot(file) {
  const relative = path.relative(root, file);
  if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error('A build asset points outside the repository.');
  }
  return file;
}

async function localPath(reference, relativeTo = root) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(reference)) {
    throw new Error(`Network resources are not allowed in the standalone build: ${reference}`);
  }
  const withoutQuery = decodeURIComponent(reference.split(/[?#]/, 1)[0]);
  const resolved = reference.startsWith('/')
    ? path.resolve(root, '.' + withoutQuery)
    : path.resolve(relativeTo, withoutQuery);
  insideRoot(resolved);
  return insideRoot(await realpath(resolved));
}

async function dataURL(reference, relativeTo) {
  if (/^(?:data:|#)/i.test(reference)) return reference;
  const file = await localPath(reference, relativeTo);
  if (!embeddedAssets.has(file)) {
    const bytes = await readFile(file);
    const mime = mimeTypes[path.extname(file).toLowerCase()];
    if (!mime) throw new Error(`Unsupported embedded asset type: ${path.relative(root, file)}`);
    embeddedAssets.set(file, `data:${mime};base64,${bytes.toString('base64')}`);
  }
  return embeddedAssets.get(file);
}

async function replaceAsync(input, pattern, replacer) {
  const matches = [...input.matchAll(pattern)];
  let output = '';
  let offset = 0;
  for (const match of matches) {
    output += input.slice(offset, match.index) + await replacer(match);
    offset = match.index + match[0].length;
  }
  return output + input.slice(offset);
}

async function inlineCSS(reference) {
  const file = await localPath(reference);
  let css = await readFile(file, 'utf8');
  if (/@import\s/i.test(css)) {
    throw new Error(`CSS imports must be removed before bundling: ${reference}`);
  }
  css = await replaceAsync(css, /url\(\s*(["']?)(.*?)\1\s*\)/gi, async (match) => {
    const url = await dataURL(match[2].trim(), path.dirname(file));
    return `url("${url}")`;
  });
  stylesheetCount++;
  return `<style data-source="${reference}">\n${css.replace(/<\/style/gi, '<\\/style')}\n</style>`;
}

async function build() {
  let html = await readFile(path.join(root, 'index.html'), 'utf8');
  const scriptBlocks = [];
  html = await replaceAsync(html, /<link\b([^>]*?)>/gi, async (match) => {
    const rel = attr(match[1], 'rel');
    const href = attr(match[1], 'href');
    if (rel?.toLowerCase() === 'stylesheet') {
      if (!href) throw new Error('A stylesheet link has no href.');
      return inlineCSS(href);
    }
    if (rel?.toLowerCase() === 'icon' && href) {
      return match[0].replace(href, await dataURL(href, root));
    }
    if (rel && /^(preconnect|dns-prefetch|preload|modulepreload)$/i.test(rel)) {
      return ''; // Every required resource is already inside this document.
    }
    return match[0];
  });
  html = await replaceAsync(html, /<script\b([^>]*?)>([\s\S]*?)<\/script\s*>/gi, async (match) => {
    const sourcePath = attr(match[1], 'src');
    const type = attr(match[1], 'type');
    if (type && !/^(?:text|application)\/javascript$/i.test(type)) {
      if (type === 'module') throw new Error('Use classic scripts for a file:// compatible build.');
      return match[0];
    }
    if (!sourcePath) {
      if (match[2].trim()) new vm.Script(match[2], { filename: 'index.html (inline)' });
      scriptBlocks.push(match[0]);
      return '';
    }
    const file = await localPath(sourcePath);
    const source = await readFile(file, 'utf8');
    new vm.Script(source, { filename: sourcePath });
    scriptCount++;
    scriptBlocks.push(`<script data-source="${sourcePath}">\n${source.replace(/<\/script/gi, '<\\/script')}\n</script>`);
    return '';
  });
  html = await replaceAsync(html, /<(?:img|source)\b([^>]*?)>/gi, async (match) => {
    const src = attr(match[1], 'src');
    if (!src || src.startsWith('data:')) return match[0];
    return match[0].replace(src, await dataURL(src, root));
  });
  if (/<script\b[^>]*\bsrc\s*=/i.test(html) || /<link\b[^>]*rel=["']stylesheet["']/i.test(html)) {
    throw new Error('The standalone document still contains an external stylesheet or script.');
  }
  if (scriptCount === 0 || stylesheetCount === 0) {
    throw new Error('Missing application scripts or styles in index.html.');
  }
  if (!/<\/body\s*>/i.test(html)) throw new Error('index.html must contain a complete body element.');
  // Deferred source scripts must still run after the DOM exists when opened as a local file.
  html = html.replace(/<\/body\s*>/i, scriptBlocks.join('\n') + '\n</body>');
  html = html.replace(/^[ \t]+$/gm, '');
  const dist = path.join(root, 'dist');
  await mkdir(dist, { recursive: true });
  await writeFile(path.join(dist, 'ARRANGIA.html'), html);
  await writeFile(path.join(dist, 'index.html'), html);
  const size = (Buffer.byteLength(html) / 1024).toFixed(1);
  process.stdout.write(`Built dist/ARRANGIA.html and dist/index.html (${size} KiB each).\n`);
  process.stdout.write(`Embedded ${scriptCount} scripts, ${stylesheetCount} stylesheets and ${embeddedAssets.size} assets. No runtime download is required.\n`);
}

build().catch((error) => {
  process.stderr.write(`UI build failed: ${error.message}\n`);
  process.exitCode = 1;
});
