/**
 * Remap the baked dark `memory-topology.svg` neutrals for light theme (#395).
 * Chromatic fills (MTE orange, unit blues/greens) stay; white ink on those chips
 * stays white. White ink on remapped grey/white planes becomes primary dark.
 */

const NEUTRALS: ReadonlyArray<readonly [string, string]> = [
  ['rgb(38,38,38)', 'rgb(255,255,255)'], // artboard → 1230 white card
  ['rgb(45,45,45)', 'rgb(243,243,243)'], // AIC row panel (#2d2d2d) → F3 lift on white
  ['rgb(53,53,53)', 'rgb(235,235,235)'], // AIV row panel (#353535) → deeper lift than AIC
  ['rgb(77,77,77)', 'rgb(201,201,201)'], // GM pillar → 1230 #C9C9C9
  ['rgb(102,102,102)', 'rgb(153,153,153)'],
];

const KEEP_WHITE_NEAR = [
  'rgb(246,158,57)',
  'rgb(102,140,247)',
  'rgb(57,121,249)',
  'rgb(132,163,248)',
  'rgb(54,193,141)',
] as const;

function remapNeutrals(svg: string): string {
  let out = svg;
  for (const [from, to] of NEUTRALS) out = out.split(from).join(to);
  return out.split('rgb(128,128,128)').join('rgb(102,102,102)');
}

function isWhite(c: string): boolean {
  const v = c.toLowerCase();
  return v === 'rgb(255,255,255)' || v === '#ffffff' || v === '#fff';
}

/** Flip white fill/stroke to `#191919` unless the element sits on a chromatic chip. */
function remapWhiteInk(svg: string): string {
  return svg.replace(
    /<(path|rect|circle|ellipse|text|polygon|polyline)([^>]*)>/g,
    (full, tag: string, attrs: string, offset: number) => {
      const fillM = attrs.match(/\bfill="([^"]+)"/);
      const strokeM = attrs.match(/\bstroke="([^"]+)"/);
      const flipFill = fillM != null && isWhite(fillM[1]!);
      const flipStroke = strokeM != null && isWhite(strokeM[1]!);
      if (!flipFill && !flipStroke) return full;

      // Use match offset — identical tags must not all look back from the first hit.
      const lookback = svg.slice(Math.max(0, offset - 1200), offset);
      if (KEEP_WHITE_NEAR.some((c) => lookback.includes(`fill="${c}"`))) return full;

      let out = attrs;
      if (flipFill && fillM) out = out.replace(fillM[0], 'fill="rgb(25,25,25)"');
      if (flipStroke && strokeM) out = out.replace(strokeM[0], 'stroke="rgb(25,25,25)"');
      return `<${tag}${out}>`;
    },
  );
}

/**
 * Dark chrome SVG → light-theme chrome SVG string.
 * White-ink first (while chip lookback still sees dark/chromatic fills), then
 * neutrals — otherwise the remapped white artboard would flip to primary dark.
 */
export function remapTopologyChromeForLight(darkSvg: string): string {
  return remapNeutrals(remapWhiteInk(darkSvg));
}
