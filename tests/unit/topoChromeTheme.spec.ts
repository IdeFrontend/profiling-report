import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { remapTopologyChromeForLight } from '../../src/ui/StatsAside/MemoryTopologyPanel/topoChromeTheme';

const svgPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../src/ui/StatsAside/MemoryTopologyPanel/memory-topology.svg',
);

describe('topoChromeTheme (#395)', () => {
  const dark = readFileSync(svgPath, 'utf8');

  it('remaps artboard / row / GM neutrals to 1230 light surfaces', () => {
    const light = remapTopologyChromeForLight(dark);
    expect(light).toContain('rgb(255,255,255)'); // artboard
    expect(light).toContain('rgb(243,243,243)'); // row panels
    expect(light).toContain('rgb(201,201,201)'); // GM #C9C9C9
    expect(light).not.toContain('rgb(38,38,38)');
    expect(light).not.toContain('rgb(45,45,45)');
    expect(light).not.toContain('rgb(77,77,77)');
  });

  it('keeps chromatic MTE / unit fills', () => {
    const light = remapTopologyChromeForLight(dark);
    expect(light).toContain('rgb(246,158,57)');
    expect(light).toContain('rgb(102,140,247)');
    expect(light).toContain('rgb(54,193,141)');
  });

  it('flips white ink on grey planes but keeps white on orange chips', () => {
    const sample = [
      '<svg>',
      '<rect fill="rgb(45,45,45)" />',
      '<path fill="rgb(255,255,255)" />',
      '<rect fill="rgb(246,158,57)" />',
      '<path fill="rgb(255,255,255)" />',
      '</svg>',
    ].join('');
    const light = remapTopologyChromeForLight(sample);
    // First white path sits on remapped F3 → primary dark.
    expect(light).toMatch(/fill="rgb\(243,243,243\)"[\s\S]*?fill="rgb\(25,25,25\)"/);
    // Second white path sits after orange chip → stays white.
    expect(light).toMatch(/fill="rgb\(246,158,57\)"[\s\S]*?fill="rgb\(255,255,255\)"/);
  });
});
