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

const CSS_QUOTE_RE = /&(?:quot|#34|#39|#x27);|["']/gi;

function findCssFunctionEnd(css, open) {
  let depth = 1;
  for (let i = open + 1; i < css.length; i++) {
    const quote = CSS_QUOTE_RE.exec(css.slice(i));
    CSS_QUOTE_RE.lastIndex = 0;
    if (quote && quote.index === 0) {
      const token = quote[0];
      const close = css.slice(i + token.length).toLowerCase().indexOf(token.toLowerCase());
      if (close < 0) return -1;
      i += token.length + close + token.length - 1;
      continue;
    }
    if (css[i] === '(') depth++;
    else if (css[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function rewriteCssImageSetRefs(text, source, target) {
  const s = String(text);
  let out = '';
  let last = 0;
  const re = /(?:-webkit-|-moz-)?(?:image-set|image)\s*\(/gi;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index;
    if (start > 0 && /[\w-]/.test(s[start - 1])) continue;
    const open = start + m[0].length - 1;
    const end = findCssFunctionEnd(s, open);
    if (end < 0) break;
    const body = s.slice(open + 1, end);
    let bodyOut = '';
    let i = 0;
    while (i < body.length) {
      const quoteRe = new RegExp(CSS_QUOTE_RE.source, 'gi');
      quoteRe.lastIndex = i;
      const q = quoteRe.exec(body);
      if (!q) {
        bodyOut += body.slice(i);
        break;
      }
      bodyOut += body.slice(i, q.index);
      const token = q[0];
      const afterOpen = q.index + token.length;
      const close = body.slice(afterOpen).toLowerCase().indexOf(token.toLowerCase());
      if (close < 0) {
        bodyOut += body.slice(q.index);
        break;
      }
      const inner = body.slice(afterOpen, afterOpen + close);
      const closeToken = body.slice(afterOpen + close, afterOpen + close + token.length);
      if (decodeHTML(inner).trim() === source) {
        bodyOut += `${token}${target}${closeToken}`;
      } else {
        bodyOut += body.slice(q.index, afterOpen + close + closeToken.length);
      }
      i = afterOpen + close + closeToken.length;
    }
    out += s.slice(last, start) + s.slice(start, open + 1) + bodyOut + s.slice(end, end + 1);
    last = end + 1;
    re.lastIndex = end + 1;
  }
  out += s.slice(last);
  return out;
}

export function rewriteAssetRefs(text, name, target) {
  const source = `assets/${name}`;
  let out = String(text);

  out = out.replace(/url\(\s*([\s\S]*?)\s*\)/gi, (full, inner) => {
    const trimmed = inner.trim();
    const decoded = stripQuotes(decodeHTML(trimmed)).trim();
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

  out = out.replace(
    /(@import\s+)(?:"([^"]*)"|'([^']*)'|(&#39;|&#x27;|&quot;|&#34;)([\s\S]*?)\4)/gi,
    (full, prefix, dq, sq, eq, eqValue) => {
      const raw = dq ?? sq ?? eqValue ?? '';
      if (stripQuotes(decodeHTML(raw)).trim() !== source) return full;
      if (dq != null) return `${prefix}"${target}"`;
      if (sq != null) return `${prefix}'${target}'`;
      return `${prefix}${eq}${target}${eq}`;
    },
  );

  const attrPattern = new RegExp(
    `(\\b(?:${URL_ATTRS})\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|(&#39;|&#x27;|&quot;|&#34;)([\\s\\S]*?)\\4|([^\\s>]+))`,
    'gi',
  );
  out = out.replace(attrPattern, (full, prefix, dq, sq, eq, eqValue, unquoted) => {
    const raw = dq ?? sq ?? eqValue ?? unquoted ?? '';
    const decoded = stripQuotes(decodeHTML(raw)).trim();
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
  out = rewriteCssImageSetRefs(out, source, target);
  return out;
}
