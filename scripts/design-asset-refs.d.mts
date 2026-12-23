export function rewriteAssetRefs(text: string, name: string, target: string): string;
export function rewriteCssImageSetRefs(text: string, source: string, target: string): string;
export function normalizeCssFunctionNames(text: string): string;
export function rewriteWhitespaceList(raw: string, rewriteToken: (token: string) => string): string;
export function rewriteSrcsetValue(raw: string, rewriteToken: (token: string) => string): string;
