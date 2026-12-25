export function rewriteAssetRefs(text: string, name: string, target: string): string;
export function isCssValueKey(key: string): boolean;
export function getCssValueRanges(key: string, value: string): Array<{ start: number; end: number }>;
export function isJsonResourceKey(key: string): boolean;
export function rewriteCssImageSetRefs(text: string, source: string, target: string): string;
export function normalizeCssFunctionNames(text: string): string;
export function rewriteWhitespaceList(raw: string, rewriteToken: (token: string) => string): string;
export function rewriteSrcsetValue(raw: string, rewriteToken: (token: string) => string): string;
