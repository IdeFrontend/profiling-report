// Rewrite asset references in shipped design files.
//
// index.html keeps the stock export's quoting: single-quoted url() values are
// entity-escaped (`url(&#39;assets/x.png&#39;)`), while arkUIDSL.json stores plain
// JSON strings. The HTML parser accepts extra whitespace, mixed case, and
// entity-encoded quotes, so match attribute syntax rather than literal spellings.
import { decodeHTML } from 'entities';

const URL_ATTRS = 'src|href|poster|data|xlink:href|background|action|formaction';

function stripQuotes(value) {
  const m = /^(['"])([\s\S]*)\1$/.exec(value);
  return m ? m[2] : value;
}

export function rewriteAssetRefs(text, name, target) {
  const source = `assets/${name}`;
  let out = String(text);

  out = out.replace(/url\(\s*([\s\S]*?)\s*\)/gi, (full, inner) => {
    const trimmed = inner.trim();
    const decoded = stripQuotes(decodeHTML(trimmed).trim());
    if (decoded !== source) return full;
    const plainQuote = /^(["'])/.exec(trimmed);
    if (plainQuote) return `url(${plainQuote[1]}${target}${plainQuote[1]})`;
    const entityQuote = /^(&#39;|&#x27;|&quot;|&#34;)/i.exec(trimmed);
    if (entityQuote) {
      const close = trimmed.slice(-entityQuote[1].length);
      if (close.toLowerCase() === entityQuote[1].toLowerCase()) {
        return `url(${entityQuote[1]}${target}${close})`;
      }
    }
    return `url(${target})`;
  });

  const attrPattern = new RegExp(
    `(\\b(?:${URL_ATTRS})\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|(&#39;|&#x27;|&quot;|&#34;)([\\s\\S]*?)\\4|([^\\s>]+))`,
    'gi',
  );
  out = out.replace(attrPattern, (full, prefix, dq, sq, eq, eqValue, unquoted) => {
    const raw = dq ?? sq ?? eqValue ?? unquoted ?? '';
    const decoded = stripQuotes(decodeHTML(raw).trim());
    if (decoded !== source) return full;
    if (dq != null) return `${prefix}"${target}"`;
    if (sq != null) return `${prefix}'${target}'`;
    if (eq != null) return `${prefix}${eq}${target}${eq}`;
    return `${prefix}${target}`;
  });

  out = out.replace(
    /("(?:src|href|poster|data|xlink:href|background|action|formaction)"\s*:\s*)("([^"]*)")/gi,
    (full, prefix, raw, value) => (decodeHTML(value).trim() === source ? `${prefix}"${target}"` : full),
  );

  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokenRe = new RegExp(`(^|[\\s,])assets/${escaped}(?=$|[\\s,])`, 'g');
  out = out.replace(/\b(srcset|imagesrcset)\s*=\s*(["'])([\s\S]*?)\2/gi,
    (full, attr, quote, value) => {
      const next = value.replace(tokenRe, `$1${target}`);
      return next === value ? full : `${attr}=${quote}${next}${quote}`;
    });
  return out;
}
