import AdmZip from 'adm-zip';
import { XMLParser } from 'fast-xml-parser';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  textNodeName: '#text',
});

function asArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function textOf(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node).trim();
  }
  if (Array.isArray(node)) return textOf(node[0]);
  if (typeof node === 'object') {
    if (node['#text'] != null) return String(node['#text']).trim();
    if (node['__text'] != null) return String(node['__text']).trim();
  }
  return '';
}

function decodeEntities(input) {
  return input
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) =>
      String.fromCodePoint(parseInt(code, 16)),
    );
}

/** Convert an XHTML body into plain text with paragraph breaks. */
export function htmlToText(html) {
  let text = html
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<(br|hr)[^>]*>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\u2022 ')
    .replace(/<[^>]+>/g, '');
  text = decodeEntities(text);
  // Collapse 3+ blank lines into 2, trim leading/trailing whitespace per line.
  text = text
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text;
}

function extractHeading(html) {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title) return decodeEntities(title[1].trim());
  const heading = html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
  if (heading) return decodeEntities(heading[1].replace(/<[^>]+>/g, '').trim());
  return '';
}

function mimeForHref(href) {
  const ext = (href.split('.').pop() || '').toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'svg') return 'image/svg+xml';
  return 'image/jpeg';
}

/**
 * Resolve a manifest href (which may contain percent-encoding or relative
 * `../` segments) against the directory that contains the OPF file.
 */
function resolvePath(opfDir, href) {
  let h = decodeURIComponent(href).replace(/\\/g, '/');
  // Strip query/fragment.
  h = h.split('#')[0].split('?')[0];
  const base = opfDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = base ? base.split('/') : [];
  for (const seg of h.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

/**
 * Parse an EPUB archive and return everything the UI needs:
 * metadata (title/author/publisher), the flattened list of pages (each page
 * is a chunk of chapter text), and the cover image if one is available.
 */
export function getEpubData(filePath, {summary=false}={}) {
  const zip = new AdmZip(filePath);
  const entries = zip.getEntries().map((e) => e.entryName);
  const textEntry = (name) => zip.readAsText(name);

  const containerName = entries.find((n) =>
    n.toLowerCase().endsWith('meta-inf/container.xml'),
  );
  if (!containerName) {
    throw new Error('Invalid EPUB: META-INF/container.xml not found');
  }

  const container = xmlParser.parse(textEntry(containerName));
  const rootfiles = asArray(container?.container?.rootfiles?.rootfile);
  const opfEntry = rootfiles
    .map((r) => r['@_full-path'])
    .find((p) => p);
  if (!opfEntry) throw new Error('Invalid EPUB: no rootfile in container.xml');

  const opfDir = opfEntry.replace(/\\/g, '/').split('/').slice(0, -1).join('/');
  const opf = xmlParser.parse(textEntry(opfEntry));

  const pkg = opf?.package || {};
  const metadata = pkg.metadata || {};

  const title = textOf(metadata.title);
  let author = textOf(metadata.creator);
  // Prefer the creator tagged with role="aut" if several creators exist.
  if (!author) {
    const creators = asArray(metadata.creator);
    const aut = creators.find((c) => c?.['@_role'] === 'aut');
    if (aut) author = textOf(aut);
  }
  const publisher = textOf(metadata.publisher);

  const manifestItems = asArray(pkg.manifest?.item);
  const manifestById = new Map(
    manifestItems.map((it) => [it['@_id'], it]).filter(([id]) => id),
  );
  const spineRefs = asArray(pkg.spine?.itemref)
    .map((r) => r['@_idref'])
    .filter((id) => id);

  // --- cover image -----------------------------------------------------
  let coverDataUrl = null;
  const coverMeta = asArray(metadata.meta).find(
    (m) => String(m?.['@_name'] || '').toLowerCase() === 'cover',
  );
  let coverId = coverMeta ? coverMeta['@_content'] : null;
  if (!coverId) {
    const coverItem = manifestItems.find((it) =>
      String(it['@_properties'] || '').split(/\s+/).includes('cover-image'),
    );
    coverId = coverItem?.['@_id'];
  }
  if (coverId) {
    const coverItem = manifestById.get(coverId);
    if (coverItem) {
      const href = resolvePath(opfDir, coverItem['@_href']);
      if (entries.includes(href)) {
        const buf = zip.readFile(href);
        coverDataUrl = `data:${mimeForHref(href)};base64,${buf.toString('base64')}`;
      }
    }
  }

  // --- flows: each spine item's full flowing text -----------------------
  // Pagination is done by the renderer so that the font-size setting can
  // re-paginate the text. Here we only collect whole-chapter text.
  const flows = [];
  let estimatedChars = 0;
  for (const idref of spineRefs) {
    const item = manifestById.get(idref);
    if (!item) continue;
    const href = resolvePath(opfDir, item['@_href']);
    if (!entries.includes(href)) continue;
    const html = textEntry(href);
    const chapterTitle = extractHeading(html) || title || '';
    const text = htmlToText(html);
    if (!text) continue;
    if(!summary)flows.push({ chapterTitle, text });
    estimatedChars += text.length;
  }

  return {
    title,
    author,
    publisher,
    pageCount: Math.max(1, Math.ceil(estimatedChars / 1000)),
    coverDataUrl,
    flows,
  };
}
