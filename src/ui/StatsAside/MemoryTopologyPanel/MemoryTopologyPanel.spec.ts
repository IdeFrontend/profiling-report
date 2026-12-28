import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, nextTick } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import MemoryTopologyPanel, {
  DEFAULT_MAX_W,
  PLATE_MAX_W,
  PLATE_SLOTS,
  SLOT_MAX_W,
  SLOTS,
  UNIT_FONT_PX,
  ZOOM_STEPS,
  ZOOM_WHEEL_TWEEN_MIN_DELTA,
  continuousZoomFromDelta,
  fitFontSize,
  nextZoom,
} from './MemoryTopologyPanel.vue';
import { TOPOLOGY_PLATE_NODE_IDS, hasDrawableTopology } from '../../../adapters/memoryTopology';
import type { TopologyPlateNodeId, TopologySlotEdgeId } from '../../../adapters/memoryTopology';

const model = {
  nodes: [
    { id: 'gm', label: 'GM' },
    { id: 'l2', label: 'L2 Cache' },
    { id: 'cube', label: 'Cube' },
    { id: 'ub', label: 'UB' },
  ],
  edges: [
    { id: 'gm-l2-read', from: 'gm', to: 'l2', label: '1.56 GB/s' },
    { id: 'l2-ub', from: 'l2', to: 'ub', label: '0.00 GB/s' },
    { id: 'vec-ub', from: 'vec', to: 'ub', label: '0.10 GB/s' },
    { id: 'ub-vec', from: 'ub', to: 'vec', label: '0.20 GB/s' },
    { id: 'gm-l2-write', from: 'gm', to: 'l2' },
    { id: 'l1-l0a', from: 'l1', to: 'l0a', label: '1.00 GB/s' },
    { id: 'l1-l0b', from: 'l1', to: 'l0b', label: '2.00 GB/s' },
    { id: 'l0a-cube', from: 'l0a', to: 'cube', label: '3.00 GB/s' },
    { id: 'l0b-cube', from: 'l0b', to: 'cube', label: '4.00 GB/s' },
    { id: 'l0c-cube', from: 'l0c', to: 'cube', label: '5.00 GB/s' },
    { id: 'cube-l0c', from: 'cube', to: 'l0c', label: '6.00 GB/s' },
    { id: 'l0c-l1', from: 'l0c', to: 'l1', label: '7 KB' },
    { id: 'l0c-l2', from: 'l0c', to: 'l2', label: '8 KB' },
  ],
};

/** Chrome geometry (448×423 units): GM x16–56, L2 x94–134, cluster rows x188–432. */
const CHROME = { gmRight: 56, l2Left: 94, l2Right: 134, clusterLeft: 188 };

/** Two panels in *one* app: the stacked aside and the fullscreen overlay render at the same time,
 *  which a pair of `mount()` calls cannot reproduce (each is its own app). */
const TwoPanels = defineComponent({
  components: { MemoryTopologyPanel },
  props: { model: { type: Object, required: true } },
  template: `<div>
    <MemoryTopologyPanel :model="model" />
    <MemoryTopologyPanel :model="model" />
  </div>`,
});

/** A gear for the whole file: the bar tweens a ladder step (PR-MEMTOP-019) with `animateProgress`,
 *  which takes each frame's time from the callback's own `now` and only the start of the step from
 *  `performance.now()` — so handing the callback a stamp past the end of the step lands the step in
 *  the click itself. Every test below that clicks a zoom control is then the same test it was
 *  before the tween existed (`await trigger('click')` still carries the post-flush placement of
 *  PR-MEMTOP-018); the tween's own curve is covered by `animateViewWindow.spec.ts`, and the one test
 *  that needs to see a step *in flight* re-stubs this with a queue of its own. */
beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(performance.now() + 10_000);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('MemoryTopologyPanel', () => {
  it('PR-MEMTOP-001: renders the chrome asset and the L2 node anchor', () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    expect(wrapper.find('[data-testid="memory-topology-panel"]').exists()).toBe(true);
    const chrome = wrapper.get('image');
    expect(chrome.attributes('href')).toContain('memory-topology.svg');
    expect(chrome.attributes('width')).toBe('448');
    expect(chrome.attributes('height')).toBe('423');
    expect(wrapper.find('[data-testid="node-l2"]').exists()).toBe(true);
    expect(wrapper.get('svg').attributes('viewBox')).toBe('16 16 416 391');
  });

  it('PR-MEMTOP-021: the five heat units are hit targets only when selectableUnits is on', async () => {
    const off = mount(MemoryTopologyPanel, { props: { model } });
    expect(off.find('[data-testid="memory-unit-ub"]').exists()).toBe(false);

    const on = mount(MemoryTopologyPanel, { props: { model, selectableUnits: true } });
    const ids = ['l1', 'ub', 'l0a', 'l0b', 'l0c'] as const;
    for (const id of ids) {
      expect(on.find(`[data-testid="memory-unit-${id}"]`).exists()).toBe(true);
    }
    expect(on.find('[data-testid="memory-unit-l2"]').exists()).toBe(false);
    await on.get('[data-testid="memory-unit-ub"]').trigger('click');
    expect(on.emitted('open-memory-unit')).toEqual([['ub']]);
  });

  it('PR-MEMTOP-021: the hit boxes are drawn before the values, so a tint cannot cover a plate', () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model, selectableUnits: true } });
    const firstValue = wrapper.get('.pr-topo__edge').element;
    for (const box of wrapper.findAll('[data-testid^="memory-unit-"]')) {
      // DOM order is a bitmask by spec.
      expect(box.element.compareDocumentPosition(firstValue) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
  });

  it('PR-MEMTOP-022: paints the selected unit, and only that one', async () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model, selectableUnits: true, selectedUnit: 'l0b' },
    });
    const on = wrapper.findAll('.pr-topo__unit--on');
    expect(on).toHaveLength(1);
    expect(on[0].attributes('data-testid')).toBe('memory-unit-l0b');
    // Baked unit words are repainted white above the tint so the selected box's label keeps
    // the same white ink as the unselected ones.
    const ink = wrapper.findAll('.pr-topo__unit-ink path');
    expect(ink).toHaveLength(5);
    for (const p of ink) expect(p.attributes('fill')).toBe('rgb(255,255,255)');
    const firstHit = wrapper.get('[data-testid="memory-unit-l1"]').element;
    const inkGroup = wrapper.get('.pr-topo__unit-ink').element;
    expect(firstHit.compareDocumentPosition(inkGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // Hover is CSS; the selected state is the only painted one.
    expect(wrapper.get('[data-testid="memory-unit-ub"]').classes()).not.toContain(
      'pr-topo__unit--on',
    );

    await wrapper.setProps({ selectedUnit: null });
    expect(wrapper.findAll('.pr-topo__unit--on')).toHaveLength(0);

    // Selected fill must beat `:hover` — otherwise hovering the active unit drops 45% → 35%.
    const src = (await import('./MemoryTopologyPanel.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-topo__unit--on,\s*\n\s*\.pr-topo__unit--on:hover\s*\{/);
    expect(src).toMatch(
      /\.pr-topo__unit--on(?::hover)?[^}]*fill:\s*color-mix\(in srgb, var\(--pr-heat-hi, #3f64ae\) 45%, transparent\)/s,
    );
    expect(src).toMatch(/stroke:\s*var\(--pr-heat-lo, #afc6ff\)/);
    expect(src).toMatch(
      /\.pr-topo__unit:hover\s*\{[^}]*fill:\s*color-mix\(in srgb, var\(--pr-heat-hi, #3f64ae\) 35%, transparent\)/s,
    );
  });

  it('light theme (#395): panel / bar use theme tokens; chrome remaps via data: URL', async () => {
    const src = (await import('./MemoryTopologyPanel.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-topo\s*\{[^}]*background:\s*var\(--pr-bg-panel/s);
    expect(src).toMatch(/\.pr-topo__bar\s*\{[^}]*background:\s*var\(--pr-topo-bar/s);
    expect(src).toContain('remapTopologyChromeForLight');
    expect(src).toContain('topoChromeTheme');
    // VS Code webview CSP allows `img-src … data:` but not `blob:` — light chrome must not
    // mint a blob href for the SVG `<image>`.
    expect(src).toContain('data:image/svg+xml;charset=utf-8');
    expect(src).not.toMatch(/URL\.createObjectURL\s*\(/);
  });

  it('light theme binds the corridor erase rects to AIV fill and keeps the blue patch', async () => {
    const root = document.createElement('div');
    root.className = 'pr-root';
    root.setAttribute('data-theme', 'light');
    document.body.appendChild(root);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve('<svg></svg>') }),
    );
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model },
      attachTo: root,
    });
    await flushPromises();
    for (const id of [
      'vec-link-erase-in',
      'vec-link-erase-out',
      'vec-link-simt-erase-corridor',
    ]) {
      expect(wrapper.get(`[data-testid="${id}"]`).attributes('fill'), id).toBe('rgb(235,235,235)');
    }
    expect(wrapper.get('[data-testid="vec-link-simt-erase-ub"]').attributes('fill')).toBe(
      'rgb(102,140,247)',
    );
    wrapper.unmount();
    root.remove();
  });

  it('dark theme binds the corridor erase rects to AIV row fill', async () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model },
    });
    await flushPromises();
    for (const id of [
      'vec-link-erase-in',
      'vec-link-erase-out',
      'vec-link-simt-erase-corridor',
    ]) {
      expect(wrapper.get(`[data-testid="${id}"]`).attributes('fill'), id).toBe('rgb(53,53,53)');
    }
    expect(wrapper.get('[data-testid="vec-link-simt-erase-ub"]').attributes('fill')).toBe(
      'rgb(102,140,247)',
    );
    wrapper.unmount();
  });

  it('light chrome fetch failure restores dark erase fill and isLight', async () => {
    const root = document.createElement('div');
    root.className = 'pr-root';
    root.setAttribute('data-theme', 'light');
    document.body.appendChild(root);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model },
      attachTo: root,
    });
    await flushPromises();
    const href = wrapper.get('.pr-topo__svg image').attributes('href') ?? '';
    expect(href.startsWith('data:image/svg+xml')).toBe(false);
    expect(wrapper.findAll('rect').some((n) => n.attributes('fill') === 'rgb(243,243,243)')).toBe(
      false,
    );
    expect(wrapper.findAll('rect').some((n) => n.attributes('fill') === 'rgb(45,45,45)')).toBe(true);
    wrapper.unmount();
    root.remove();
  });

  it('PR-MEMTOP-023: a unit click selects — it does not navigate, toggle, or eat the context menu', async () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model, selectableUnits: true, selectedUnit: 'ub' },
    });
    // Re-clicking the selected unit emits the same id; the panel never toggles it off itself.
    await wrapper.get('[data-testid="memory-unit-ub"]').trigger('click');
    expect(wrapper.emitted('open-memory-unit')).toEqual([['ub']]);
    expect(wrapper.get('[data-testid="memory-unit-ub"]').classes()).toContain('pr-topo__unit--on');
    // It is a selection, not the 全屏 control.
    expect(wrapper.emitted('open-fullscreen')).toBeUndefined();
    // And the diagram's contextmenu path is unchanged inside a unit box.
    await wrapper.get('[data-testid="memory-unit-l1"]').trigger('contextmenu');
    expect(wrapper.emitted('open-details')).toHaveLength(1);
  });

  it('PR-MEMTOP-001b: chrome has no baked sample GB/s glyphs (overlay-only values)', async () => {
    // The simplified export ships outlined sample values in amber (`rgb(249,183,102)`). Those must
    // be stripped in-repo — otherwise panel overlays double-print on top of them (gelu.npu-rep).
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const dir = dirname(fileURLToPath(import.meta.url));
    const svg = readFileSync(join(dir, 'memory-topology.svg'), 'utf8');
    expect(svg).not.toContain('rgb(249,183,102)');
    expect(svg.toLowerCase()).not.toContain('<text');

    // Under-word util `%` samples were white path fills (same strip pass). Their centres must stay
    // empty so overlays own the plate — not a leftover white `0.00%` under Scalar/Vec/Cube/L2.
    const STRIPPED_UTIL: ReadonlyArray<readonly [string, number, number]> = [
      ['L2 peak', 114.1, 218.3],
      ['Cube util', 338.1, 95.3],
      ['AIV Scalar util', 282.2, 321.0],
      ['Vec util', 372.1, 367.8],
    ];
    const whiteCentres: Array<{ cx: number; cy: number }> = [];
    for (const m of svg.matchAll(/<path\b([\s\S]*?)\/>/g)) {
      const attrs = m[1] ?? '';
      if (!attrs.includes('fill="rgb(255,255,255)"')) continue;
      const d = /\bd="([^"]*)"/.exec(attrs)?.[1];
      if (!d) continue;
      const nums = [...d.matchAll(/[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/g)].map((x) => Number(x[0]));
      const xs = nums.filter((_, i) => i % 2 === 0);
      const ys = nums.filter((_, i) => i % 2 === 1);
      if (xs.length === 0 || ys.length === 0) continue;
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      if (maxY - minY > 10) continue;
      whiteCentres.push({ cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 });
    }
    for (const [name, x, y] of STRIPPED_UTIL) {
      const hit = whiteCentres.some((c) => Math.hypot(c.cx - x, c.cy - y) < 4);
      expect(hit, `leftover white util glyph near ${name} (${x}, ${y})`).toBe(false);
    }
  });

  it('PR-MEMTOP-001c: chrome keeps static box labels after the sample strip', async () => {
    // Over-stripping white sample glyphs also deleted DCache/ICache/SS/L0*/FixPipe outlined
    // labels, leaving gray/blue/orange boxes empty. Required label centres (chrome units):
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const dir = dirname(fileURLToPath(import.meta.url));
    const svg = readFileSync(join(dir, 'memory-topology.svg'), 'utf8');

    const REQUIRED: ReadonlyArray<readonly [string, number, number]> = [
      ['DCache (AIC)', 215.2, 170.0],
      ['ICache (AIC)', 213.2, 186.0],
      ['DCache (AIV)', 215.2, 242.0],
      ['ICache (AIV)', 213.2, 258.0],
      ['SS', 309.9, 208.8],
      ['L0A', 272.6, 59.4],
      ['L0B', 272.5, 84.2],
      ['BT', 272.6, 110.9],
      ['FP', 272.6, 136.7],
      ['FixPipe (L0C→L2)', 336.8, 151.4],
      ['FixPipe (L0C→UB)', 381.8, 282.4],
      ['FixPipe (L1→FP)', 237.9, 137.4],
      ['MTE_1 L1→L0A', 237.6, 59.4],
      ['MTE_1 L1→L0B', 237.6, 84.4],
      ['MTE_1 L1→BT', 237.6, 112.4],
      ['MTE_2 L2→L1', 158.4, 98.4],
      ['MTE_3 AIV mid', 341.8, 272.4],
      ['MTE_2 L2→UB', 217.9, 321.4],
      ['MTE_3 UB→L2', 217.8, 336.4],
      ['MTE_2 bottom', 217.9, 378.4],
    ];

    // Figma paths are `id="" d="…" fill="…" />` — `\bd=` avoids matching the trailing
    // `d=""` of `id=""`, and `[\s\S]*?` spans the multiline attribute block.
    const whiteCentres: Array<{ cx: number; cy: number }> = [];
    for (const m of svg.matchAll(/<path\b([\s\S]*?)\/>/g)) {
      const attrs = m[1] ?? '';
      if (!attrs.includes('fill="rgb(255,255,255)"')) continue;
      const d = /\bd="([^"]*)"/.exec(attrs)?.[1];
      if (!d) continue;
      const nums = [...d.matchAll(/[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/g)].map((x) => Number(x[0]));
      const xs = nums.filter((_, i) => i % 2 === 0);
      const ys = nums.filter((_, i) => i % 2 === 1);
      if (xs.length === 0 || ys.length === 0) continue;
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      if (maxY - minY > 10) continue;
      whiteCentres.push({ cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 });
    }

    for (const [name, x, y] of REQUIRED) {
      const hit = whiteCentres.some((c) => Math.abs(c.cx - x) <= 3 && Math.abs(c.cy - y) <= 3);
      expect(hit, `missing static label path for ${name} near (${x}, ${y})`).toBe(true);
    }
  });

  it('PR-MEMTOP-001d: SLOTS never sit on orange MTE/FixPipe chip centres', async () => {
    // Remasuring onto white-under-orange chip rects put GB/s overlays on MTE labels.
    // Chip centres come from the chrome's `#f69e39` / `rgb(246,158,57)` rects — not a hardcoded list.
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const dir = dirname(fileURLToPath(import.meta.url));
    const svg = readFileSync(join(dir, 'memory-topology.svg'), 'utf8');
    const chips: Array<{ cx: number; cy: number }> = [];
    for (const m of svg.matchAll(/<rect\b([\s\S]*?)\/>/g)) {
      const attrs = m[1] ?? '';
      if (!/rgb\(246,\s*158,\s*57\)|#f69e39/i.test(attrs)) continue;
      const x = Number(/\bx="([^"]+)"/.exec(attrs)?.[1]);
      const y = Number(/\by="([^"]+)"/.exec(attrs)?.[1]);
      const w = Number(/\bwidth="([^"]+)"/.exec(attrs)?.[1]);
      const h = Number(/\bheight="([^"]+)"/.exec(attrs)?.[1]);
      if (![x, y, w, h].every(Number.isFinite)) continue;
      chips.push({ cx: x + w / 2, cy: y + h / 2 });
    }
    expect(chips.length).toBeGreaterThanOrEqual(10);

    // Amber corridor sample centres (remasure targets) — slots must stay near these, not chips.
    const AMBER: ReadonlyArray<readonly [TopologySlotEdgeId, number, number]> = [
      ['gm-l2-read', 75.1, 200.3],
      ['gm-l2-write', 75.2, 219.3],
      ['l2-ub', 159.7, 315.2],
      ['ub-l2', 159.6, 331.2],
      ['l2-l1-read', 160.1, 87.9],
      ['l1-l0a', 239.1, 49.8],
      ['l1-l0b', 239.1, 74.8],
      ['l0a-cube', 300.9, 54.8],
      ['l0b-cube', 300.9, 79.8],
      ['cube-l0c', 373.6, 83.8],
      ['ub-l1', 373.6, 267.4],
    ];
    for (const [edge, ax, ay] of AMBER) {
      const slots = SLOTS[edge];
      expect(slots.length, edge).toBe(1);
      const [[sx, sy]] = slots;
      expect(Math.hypot(sx - ax, sy - ay), `${edge} vs amber`).toBeLessThan(2.5);
    }
    // ub-vec / vec-ub left the amber glyphs when both links moved onto the nested SIMD box.
    expect(SLOTS['ub-vec']).toEqual([[335.7, 337.8]]);
    expect(SLOTS['vec-ub']).toEqual([[335.6, 349.8]]);

    for (const [edge, slots] of Object.entries(SLOTS)) {
      for (const [sx, sy] of slots) {
        for (const { cx, cy } of chips) {
          const onChip = Math.hypot(sx - cx, sy - cy) < 6;
          expect(onChip, `${edge} slot (${sx}, ${sy}) on chip (${cx}, ${cy})`).toBe(false);
        }
      }
    }
  });

  it('PR-MEMTOP-002: renders data-driven edge labels', () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    expect(wrapper.text()).toContain('1.56 GB/s');
    // AIV × 2 chrome: one plate per UB↔SIMD edge (slot index still unique for getByTestId).
    expect(wrapper.find('[data-testid="edge-vec-ub-0"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="edge-vec-ub-1"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="edge-ub-vec-0"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="edge-ub-vec-1"]').exists()).toBe(false);
    for (const id of ['l1-l0a', 'l1-l0b', 'l0a-cube', 'l0b-cube', 'cube-l0c']) {
      expect(wrapper.get(`[data-testid="edge-${id}-0"]`).text().length).toBeGreaterThan(0);
    }
  });

  it('PR-MEMTOP-002d (#391): renders L0C→UB and UB→L1 labels at their chrome slots', () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: {
        model: {
          ...model,
          plates: [],
          edges: [
            { id: 'l0c-ub', from: 'l0c', to: 'ub', label: '4.00 GB/s' },
            { id: 'ub-l1', from: 'ub', to: 'l1', label: '7.00 GB/s' },
          ],
        },
      },
    });
    expect(wrapper.get('[data-testid="edge-l0c-ub-0"]').text()).toBe('4.00 GB/s');
    expect(wrapper.get('[data-testid="edge-ub-l1-0"]').text()).toBe('7.00 GB/s');
  });

  it('PR-MEMTOP-002c: Cube↔L0C is one plate; Cube util sits under CUBE', () => {
    // Simplified chrome: one corridor plate (~373.5, 85.5) and one under-CUBE util sample
    // (~338.1, 95.3). Remasure must not stack cube-l0c + l0c-cube 5u apart (double GB/s) or
    // park the Cube badge at y=100 (below the sample).
    expect(SLOTS['cube-l0c']).toEqual([[373.6, 83.8]]);
    expect(SLOTS['l0c-cube']).toEqual([]);
    expect(PLATE_SLOTS.cube).toEqual([[338.1, 95.3]]);
    // Cube box is x322–354, y54–123 — badge centre must sit inside it, under the word (~y85).
    const [[cx, cy]] = PLATE_SLOTS.cube;
    expect(cx).toBeGreaterThan(322);
    expect(cx).toBeLessThan(354);
    expect(cy).toBeGreaterThan(84);
    expect(cy).toBeLessThan(110);

    const wrapper = mount(MemoryTopologyPanel, {
      props: {
        model: {
          ...model,
          plates: [{ node: 'cube', label: '0.00%' }],
          edges: model.edges.map((e) =>
            e.id === 'cube-l0c' || e.id === 'l0c-cube'
              ? { ...e, label: '0.00 GB/s' }
              : e,
          ),
        },
      },
    });
    expect(wrapper.find('[data-testid="edge-cube-l0c-0"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="edge-cube-l0c-0"]').text()).toBe('0.00 GB/s');
    expect(wrapper.find('[data-testid="edge-l0c-cube-0"]').exists()).toBe(false);
    const cubeGb = wrapper
      .findAll('text.pr-topo__edge')
      .filter((el) => el.text() === '0.00 GB/s' && Number(el.attributes('x')) > 360);
    expect(cubeGb).toHaveLength(1);
    expect(wrapper.get('[data-testid="plate-cube-0"]').text()).toBe('0.00%');
    // The unit control centres its word/value block vertically in the CUBE box.
    expect(Number(wrapper.get('[data-testid="plate-cube-0"]').attributes('y'))).toBeCloseTo(94.51425, 5);
  });

  it('PR-MEMTOP-016: unit badges sit on stripped util centres, clear of the unit word', () => {
    // Unit-word white centres (chrome paths) vs under-word util sample centres used for overlays.
    const WORDS: Record<TopologyPlateNodeId, readonly [number, number]> = {
      aiv_scalar: [282.0, 309.07],
      vec: [371.86, 359.07],
      cube: [338.0, 84.57],
      simt: [366.5, 305.0],
      aic_scalar: [310.0, 173.0],
      aiv_scalar_unit: [310.0, 244.0],
    };
    const UTIL: Record<TopologyPlateNodeId, readonly [number, number]> = {
      aiv_scalar: [282.2, 321.0],
      vec: [372.1, 366.8],
      cube: [338.1, 95.3],
      simt: [372.2, 325.3],
      aic_scalar: [310.05, 184.065],
      aiv_scalar_unit: [310.05, 255.065],
    };
    for (const node of TOPOLOGY_PLATE_NODE_IDS) {
      expect(PLATE_SLOTS[node]).toEqual([UTIL[node]]);
    }
    for (const node of TOPOLOGY_PLATE_NODE_IDS) {
      const [[px, py]] = PLATE_SLOTS[node];
      const [wx, wy] = WORDS[node];
      // Half of BASE_FONT_PX (6.3) mid-baseline ≈ 3.15; require ≥6u so badge body clears the word.
      expect(Math.hypot(px - wx, py - wy), `${node} plate vs word`).toBeGreaterThanOrEqual(6);
    }

    const wrapper = mount(MemoryTopologyPanel, {
      props: {
        model: {
          ...model,
          nodes: [
            ...model.nodes.map((n) =>
              n.id === 'l2' ? { ...n, peakPct: 12.5 } : n,
            ),
            { id: 'vec', label: 'Vec' },
            { id: 'aiv_scalar', label: 'Scalar' },
          ],
          plates: [
            { node: 'aiv_scalar', label: '57.90%' },
            { node: 'vec', label: '2.18%' },
            { node: 'cube', label: '0.00%' },
          ],
        },
      },
    });
    // Data Cache sits on the 12-unit pitch between the word and the percent.
    expect(Number(wrapper.get('[data-testid="plate-aiv_scalar-0"]').attributes('y'))).toBeCloseTo(333.51425, 5);
    // SIMD (`vec`) is centred in its nested box (361, 332, 53×27), not on the old export slot.
    const vecPlate = wrapper.get('[data-testid="plate-vec-0"]');
    expect(Number(vecPlate.attributes('x'))).toBeCloseTo(387.5, 5);
    expect(Number(vecPlate.attributes('y'))).toBeCloseTo(351.51425, 5);
    expect(Number(wrapper.get('[data-testid="node-l2-peak"]').attributes('y'))).toBeCloseTo(217.546, 5);
    expect(Number(wrapper.get('[data-testid="node-l2-peak"]').attributes('x'))).toBeCloseTo(114, 5);
    // L2 peak vs L2 word (114.2, 204.5) — must clear half-cap (~3.15); sample band is ~13.8u under.
    expect(Math.hypot(114.1 - 114.2, 218.3 - 204.5)).toBeGreaterThanOrEqual(12);
  });

  it('PR-MEMTOP-002b: every drawn value has a unique testid', () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const drawn = wrapper
      .findAll('[data-testid^="edge-"]')
      .map((el) => el.attributes('data-testid'));
    expect(drawn.length).toBeGreaterThan(1);
    expect(new Set(drawn).size).toBe(drawn.length);
  });

  it('PR-MEMTOP-003: omits NA/missing edge labels', () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const gmWrite = wrapper.findAll('[data-testid="edge-gm-l2-write-0"]');
    expect(gmWrite.length).toBe(1);
    expect(gmWrite[0]!.text()).not.toContain('GB/s');
  });

  it('PR-MEMTOP-004: hides diagram when model empty', () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model: null } });
    expect(wrapper.find('[data-testid="memory-topology-panel"]').exists()).toBe(false);
  });

  it('PR-MEMTOP-004: hides when only slotless edges are labelled', () => {
    const slotless = {
      nodes: model.nodes,
      edges: [
        { id: 'l0c-l1', from: 'l0c', to: 'l1', label: '7 KB' },
        { id: 'l0c-l2', from: 'l0c', to: 'l2', label: '8 KB' },
        { id: 'l2-l1-write', from: 'l2', to: 'l1', label: '1.00 GB/s' },
      ],
    };
    expect(hasDrawableTopology(slotless)).toBe(false);
    const wrapper = mount(MemoryTopologyPanel, { props: { model: slotless } });
    expect(wrapper.find('[data-testid="memory-topology-panel"]').exists()).toBe(false);
  });

  it('PR-MEMTOP-004: empty-slot l0c-cube alone is not drawable (before fold)', () => {
    const reverseOnly = {
      nodes: model.nodes,
      edges: [{ id: 'l0c-cube', from: 'l0c', to: 'cube', label: '5.00 GB/s' }],
    };
    expect(hasDrawableTopology(reverseOnly)).toBe(false);
    const wrapper = mount(MemoryTopologyPanel, { props: { model: reverseOnly } });
    expect(wrapper.find('[data-testid="memory-topology-panel"]').exists()).toBe(false);
  });

  it('PR-MEMTOP-005: edge labels update when model changes', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    expect(wrapper.text()).toContain('1.56 GB/s');
    await wrapper.setProps({
      model: {
        ...model,
        edges: [{ id: 'gm-l2-read', from: 'gm', to: 'l2', label: '9.99 GB/s' }],
      },
    });
    expect(wrapper.text()).toContain('9.99 GB/s');
    expect(wrapper.text()).not.toContain('1.56 GB/s');
  });

  it('PR-MEMTOP-006: edge labels sit in the pillar corridors', () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: {
        model: {
          ...model,
          edges: [
            { id: 'gm-l2-read', from: 'gm', to: 'l2', label: '16.89 GB/s' },
            { id: 'l2-ub', from: 'l2', to: 'ub', label: '16.76 GB/s' },
            { id: 'l2-l1-read', from: 'l2', to: 'l1', label: '1.20 GB/s' },
          ],
        },
      },
    });
    const x = (id: string): number =>
      Number(wrapper.get(`[data-testid="edge-${id}-0"]`).attributes('x'));

    // GM↔L2 labels sit between the GM pillar and the L2 pillar...
    expect(x('gm-l2-read')).toBeGreaterThan(CHROME.gmRight);
    expect(x('gm-l2-read')).toBeLessThan(CHROME.l2Left);
    // L2→L1 and L2→UB sit in the L2↔row corridor (amber sample centres), not on MTE chips.
    expect(x('l2-l1-read')).toBeGreaterThan(CHROME.l2Right);
    expect(x('l2-l1-read')).toBeLessThan(CHROME.clusterLeft);
    expect(x('l2-ub')).toBeGreaterThan(CHROME.l2Right);
    expect(x('l2-ub')).toBeLessThan(CHROME.clusterLeft);
  });

  it('PR-MEMTOP-007: shows L2 Peak(%) when peakPct set', () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: {
        model: {
          ...model,
          nodes: model.nodes.map((n) => (n.id === 'l2' ? { ...n, peakPct: 81.25 } : n)),
          edges: [
            ...model.edges,
            { id: 'l2-hit', from: 'l2', to: 'l2', label: '81.25%' },
          ],
        },
      },
    });
    expect(wrapper.get('[data-testid="node-l2-peak"]').text()).toBe('81.25%');
    expect(wrapper.text()).not.toMatch(/\bPeak\b/);
    expect(wrapper.find('[data-testid="edge-l2-hit"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="node-l2"]').classes()).toContain('pr-topo__l2');
  });

  it('PR-MEMTOP-007b: omits Peak chrome when peakPct absent', () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    expect(wrapper.find('[data-testid="node-l2-peak"]').exists()).toBe(false);
  });

  it('PR-MEMTOP-007c: falls back to the l2-hit label in the same plate', () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: {
        model: {
          ...model,
          edges: [...model.edges, { id: 'l2-hit', from: 'l2', to: 'l2', label: '77.50%' }],
        },
      },
    });
    // No peakPct, so the one plate shows the hit rate and keeps the `l2-hit` testid.
    const plate = wrapper.get('[data-testid="edge-l2-hit"]');
    expect(plate.text()).toBe('77.50%');
    expect(wrapper.find('[data-testid="node-l2-peak"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-testid="edge-l2-hit"]')).toHaveLength(1);
    expect(wrapper.find('svg').text()).not.toContain('77.50%77.50%');
  });

  it('PR-MEMTOP-016 (UI-49): paints an in-box unit badge per plated unit, blank otherwise', () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: {
        model: {
          ...model,
          nodes: [...model.nodes, { id: 'vec', label: 'Vec' }, { id: 'aiv_scalar', label: 'Scalar' }],
          plates: [
            { node: 'aiv_scalar', label: '57.90%' },
            { node: 'vec', label: '56.06%' },
          ],
        },
      },
    });
    // One element per plated unit on the AIV × 2 chrome (DATA-28 one field → one badge).
    const scalar = wrapper.findAll('[data-testid^="plate-aiv_scalar-"]');
    expect(scalar).toHaveLength(1);
    expect(scalar.every((el) => el.text() === '57.90%')).toBe(true);
    expect(wrapper.findAll('[data-testid^="plate-vec-"]')).toHaveLength(1);
    expect(wrapper.get('[data-testid="plate-vec-0"]').classes()).toContain('pr-topo__pct');
    // Cube / Scalar(AIC) / SIMT / FixP have no producer field (`NA`), so they carry no badge at
    // all — 2 drawn (scalar + vec), not 11.
    expect(wrapper.findAll('[data-testid^="plate-"]')).toHaveLength(2);

    // The in-box badges join the text alternative, named once per unit.
    const id = wrapper.get('svg').attributes('aria-describedby')!;
    const summary = wrapper.get(`[id="${id}"]`);
    expect(summary.text()).toContain('Scalar: 57.90%');
    expect(summary.text()).toContain('Vec: 56.06%');
    expect(summary.text()).not.toContain('(AIV0, AIV1)');
  });

  it('PR-MEMTOP-008: right-click emits open-details', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    await wrapper.get('[data-testid="memory-topology-panel"]').trigger('contextmenu');
    expect(wrapper.emitted('open-details')).toHaveLength(1);
  });

  it('PR-MEMTOP-008b: right-click does not emit when openDetailsOnContextmenu is false', async () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model, openDetailsOnContextmenu: false },
    });
    await wrapper.get('[data-testid="memory-topology-panel"]').trigger('contextmenu');
    expect(wrapper.emitted('open-details')).toBeUndefined();
  });

  it('PR-MEMTOP-008c: right-click on chrome, including the 8px gap, is not the diagram gesture', async () => {
    // The controls live inside the panel that carries the handler, so without a guard a right-click
    // on a control — or in the 8px gap between strip and fullscreen chip — opens the memory CSV
    // overlay over the chrome that was clicked.
    const wrapper = mount(MemoryTopologyPanel, { props: { model, showFullscreen: true } });
    const controls = wrapper.get('.pr-topo__controls');
    expect(controls.find('[data-testid="topology-controls"]').exists()).toBe(true);
    expect(controls.find('[data-testid="topology-fullscreen"]').exists()).toBe(true);
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('contextmenu');
    await wrapper.get('[data-testid="topology-controls"]').trigger('contextmenu');
    await wrapper.get('[data-testid="topology-fullscreen"]').trigger('contextmenu');
    // The gap has no child, so a hit there targets the shared wrapper itself.
    await controls.trigger('contextmenu');
    expect(wrapper.emitted('open-details')).toBeUndefined();
    // The diagram itself still emits.
    await wrapper.get('[data-testid="topology-viewport"]').trigger('contextmenu');
    expect(wrapper.emitted('open-details')).toHaveLength(1);
  });

  it('PR-MEMTOP-009: edges with no chrome slot are not drawn', () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: {
        model: {
          ...model,
          edges: [
            ...model.edges,
            { id: 'l2-l1-write', from: 'l2', to: 'l1', label: '9.00 GB/s' },
          ],
        },
      },
    });
    // The export carries no KB plate, so L0C→L1 / L0C→GM datagrams stay in the 详情 tabs.
    // FixP-routed `l2-l1-write` stays blank pending UI-48.
    expect(wrapper.findAll('[data-testid^="edge-l0c-l1"]')).toHaveLength(0);
    expect(wrapper.findAll('[data-testid^="edge-l0c-l2"]')).toHaveLength(0);
    expect(wrapper.findAll('[data-testid^="edge-l2-l1-write"]')).toHaveLength(0);
    expect(wrapper.text()).not.toContain('KB');
    expect(wrapper.text()).not.toContain('9.00 GB/s');
  });

  it('PR-MEMTOP-011: describes the drawn values to assistive tech', () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const id = wrapper.get('svg').attributes('aria-describedby');
    expect(id).toBeTruthy();
    const summary = wrapper.get(`[id="${id}"]`);
    expect(summary.classes()).toContain('pr-topo__sr');
    // Node labels from the model, so the numbers are not bare text.
    expect(summary.text()).toContain('GM → L2 Cache: 1.56 GB/s');
    expect(summary.text()).toContain('L2 Cache → UB: 0.00 GB/s');
    expect(summary.text()).toContain('UB → vec: 0.20 GB/s');
    // AIV × 2 chrome: one slot per edge — not the dual AIV0/AIV1 pair wording.
    expect(summary.text()).not.toContain('(AIV0, AIV1)');
    expect(summary.text().match(/L2 Cache → UB/g)).toHaveLength(1);
    // Only slots the diagram draws: `l0c-l1` / `l0c-l2` carry KB and have no plate.
    expect(summary.text()).not.toContain('KB');
    expect(summary.text()).not.toContain('7 KB');
  });

  it('PR-MEMTOP-012: suppresses overlays and warns once when chrome fails to load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // In-box badges are value overlays too: they live at sketch coordinates the chrome does not
      // draw, so they must vanish with the link values rather than float over an empty rectangle.
      const wrapper = mount(MemoryTopologyPanel, {
        props: {
          model: {
            ...model,
            nodes: [...model.nodes, { id: 'vec', label: 'Vec' }],
            plates: [{ node: 'vec', label: '56.06%' }],
          },
        },
      });
      expect(wrapper.find('[data-testid="edge-gm-l2-read-0"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="plate-vec-0"]').exists()).toBe(true);
      expect(wrapper.get('svg').attributes('aria-describedby')).toBeTruthy();
      await wrapper.get('image').trigger('error');
      expect(wrapper.find('[data-testid="edge-gm-l2-read-0"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid^="plate-"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="node-l2"]').exists()).toBe(false);
      expect(wrapper.find('.pr-topo__sr').exists()).toBe(false);
      expect(wrapper.find('[data-testid="topology-controls"]').exists()).toBe(false);
      expect(wrapper.get('svg').attributes('aria-describedby')).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('memory-topology.svg');
      await wrapper.get('image').trigger('error');
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
  it('PR-MEMTOP-011: gives each instance its own description id', () => {
    // A hardcoded id would collide and point both diagrams at one description. `useId` is unique
    // per app, which two separate `mount()` calls would not reproduce (each is its own app).
    const wrapper = mount(TwoPanels, { props: { model } });
    const ids = wrapper.findAll('svg[role="img"]').map((s) => s.attributes('aria-describedby'));
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(wrapper.findAll('.pr-topo__sr')).toHaveLength(2);
    expect(wrapper.get(`[id="${ids[0]}"]`).text()).toBe(wrapper.get(`[id="${ids[1]}"]`).text());
    expect(wrapper.get(`[id="${ids[0]}"]`).text().length).toBeGreaterThan(0);
  });
});

describe('MemoryTopologyPanel zoom / fullscreen bar (PR-MEMTOP-013/014/015)', () => {
  it('PR-MEMTOP-014: renders 缩小 / readout / 放大 / 适应窗口 in the export order', () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const bar = wrapper.get('[data-testid="topology-controls"]');
    expect(
      bar.findAll('button, span[data-testid]').map((n) => n.attributes('data-testid')),
    ).toEqual([
      'topology-zoom-out',
      'topology-zoom-percent',
      'topology-zoom-in',
      'topology-zoom-fit',
    ]);
    expect(wrapper.get('[data-testid="topology-zoom-out"]').attributes('aria-label')).toBe('缩小');
    expect(wrapper.get('[data-testid="topology-zoom-in"]').attributes('aria-label')).toBe('放大');
    expect(wrapper.get('[data-testid="topology-zoom-fit"]').attributes('aria-label')).toBe(
      '适应窗口',
    );
    // No host asked for fullscreen here (the overlay is already full).
    expect(wrapper.find('[data-testid="topology-fullscreen"]').exists()).toBe(false);
  });

  it('PR-MEMTOP-014: 缩放控件 strip + sibling 放大全屏 chip match screenshot fills', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model, showFullscreen: true } });
    const src = (await import('./MemoryTopologyPanel.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-topo__bar\s*\{[^}]*background:\s*var\(--pr-topo-bar,\s*rgba\(255, 255, 255, 0\.05\)\)/s);
    expect(src).toMatch(/\.pr-topo__bar\s*\{[^}]*border-radius:\s*6px/s);
    expect(src).toMatch(/\.pr-topo__bar\s*\{[^}]*box-shadow:\s*var\(--pr-topo-bar-shadow/s);
    expect(src).not.toMatch(/\.pr-topo__bar\s*\{[^}]*backdrop-filter/s);
    expect(src).toMatch(/\.pr-topo__bar\s*\{[^}]*justify-content:\s*flex-start/s);
    expect(src).toMatch(/\.pr-topo__bar\s*\{[^}]*padding:\s*0;/s);
    expect(src).toMatch(/\.pr-topo__zoom\s*\{[^}]*flex:\s*0 0 31px/s);
    expect(src).toMatch(/\.pr-topo__zoom\s*\{[^}]*margin-left:\s*19px/s);
    expect(src).toMatch(/\.pr-topo__bar-sep\s*\{[^}]*left:\s*132px/s);
    expect(src).toMatch(/\.pr-topo__ctrl--accent \.pr-icon\s*\{[^}]*width:\s*13\.36px/s);
    expect(src).toMatch(/\.pr-topo__ctrl--accent \.pr-icon\s*\{[^}]*height:\s*16\.19px/s);
    expect(src).toMatch(/\.pr-topo\s*\{[^}]*max-width:\s*448px/s);
    expect(src).not.toMatch(/\.pr-topo\s*\{[^}]*height:\s*467px/s);
    expect(src).toMatch(/ref="measurePctTwin"\s+class="pr-topo__pct"/);
    expect(src).toMatch(/\.pr-topo__ctrl--tile\s*\{[^}]*width:\s*28px/s);
    expect(src).toMatch(/\.pr-topo__ctrl--accent\s*\{[^}]*color:\s*var\(--pr-playhead,\s*#317af7\)/s);
    expect(src).toMatch(/\.pr-topo__ctrl\s*\{[^}]*width:\s*24px/s);
    expect(src).toMatch(/\.pr-topo__ctrl\s*\{[^}]*height:\s*24px/s);
    expect(src).toMatch(/\.pr-topo__bar-sep\s*\{[^}]*background:\s*var\(--pr-topo-bar-sep/s);
    expect(src).toMatch(/\.pr-topo__ctrl:hover:not\(:disabled\)\s*\{[^}]*background:\s*var\(--pr-topo-bar-hover/s);
    expect(src).toMatch(
      /\.pr-topo__ctrl--tile:hover:not\(:disabled\)\s*\{[^}]*background:\s*var\(--pr-topo-tile-hover/s,
    );
    // Shared wrapper keeps the strip and chip coordinates, with the 8px gap between them.
    expect(src).toMatch(/\.pr-topo__controls\s*\{[^}]*right:\s*16px/s);
    expect(src).toMatch(/\.pr-topo__controls\s*\{[^}]*bottom:\s*16px/s);
    expect(src).toMatch(/\.pr-topo__controls\s*\{[^}]*width:\s*208px/s);
    expect(src).toMatch(/\.pr-topo__controls\s*\{[^}]*height:\s*28px/s);
    expect(src).toMatch(/\.pr-topo__bar\s*\{[^}]*left:\s*0;/s);
    expect(src).toMatch(/\.pr-topo__bar\s*\{[^}]*bottom:\s*0;/s);
    expect(src).toMatch(/\.pr-topo__fullscreen\s*\{[^}]*right:\s*0;/s);
    expect(src).toMatch(/\.pr-topo__fullscreen\s*\{[^}]*bottom:\s*0;/s);
    // 全屏 is outside the strip (sibling button under .pr-topo__controls).
    expect(wrapper.get('[data-testid="topology-fullscreen"]').classes()).toContain(
      'pr-topo__ctrl--tile',
    );
    expect(wrapper.get('.pr-topo__bar').find('[data-testid="topology-fullscreen"]').exists()).toBe(
      false,
    );
  });

  it('PR-MEMTOP-014: renders 全屏 last only when the host asks for it', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model, showFullscreen: true } });
    const bar = wrapper.get('[data-testid="topology-controls"]');
    expect(bar.findAll('button').map((b) => b.attributes('data-testid'))).toEqual([
      'topology-zoom-out',
      'topology-zoom-in',
      'topology-zoom-fit',
    ]);
    const fullscreen = wrapper.get('[data-testid="topology-fullscreen"]');
    expect(fullscreen.classes()).toContain('pr-topo__fullscreen');
    expect(fullscreen.attributes('aria-label')).toBe('全屏');
    // Fit-window glyph matches origin/master (corners + inner square), not the broken expand path.
    const glyph = fullscreen.get('svg');
    expect(glyph.attributes('viewBox')).toBe('0 0 16 16');
    expect(glyph.get('path').attributes('d')).toBe('M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3');
    expect(glyph.get('path').attributes('stroke')).toBe('currentColor');
    expect(glyph.get('rect').attributes('width')).toBe('6');
    expect(fullscreen.html()).not.toContain('M.42 1.17');
    // The panel never mounts the overlay itself — it only asks the host.
    expect(wrapper.find('[data-testid="topology-fullscreen-overlay"]').exists()).toBe(false);
    await fullscreen.trigger('click');
    expect(wrapper.emitted('open-fullscreen')).toHaveLength(1);
  });

  it('PR-MEMTOP-015: steps the ladder one stop per click and clamps at both ends', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const readout = wrapper.get('[data-testid="topology-zoom-percent"]');
    const zoomIn = wrapper.get('[data-testid="topology-zoom-in"]');
    const zoomOut = wrapper.get('[data-testid="topology-zoom-out"]');
    expect(readout.text()).toBe('100%');
    // Both ends of the 1.5× ladder are reachable — and disabled there, not silently no-op.
    expect(zoomOut.attributes('disabled')).toBeUndefined();
    await zoomOut.trigger('click');
    expect(readout.text()).toBe('67%'); // 100 / 1.5
    await zoomOut.trigger('click');
    expect(readout.text()).toBe('50%');
    expect(zoomOut.attributes('disabled')).toBeDefined();
    for (let i = 0; i < ZOOM_STEPS.length; i++) await zoomIn.trigger('click');
    expect(readout.text()).toBe('500%');
    expect(zoomIn.attributes('disabled')).toBeDefined();
  });

  it('PR-MEMTOP-015: 适应窗口 resets the readout and the scroll origin', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    const viewport = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]').element;
    viewport.scrollTop = 120;
    viewport.scrollLeft = 40;
    await wrapper.get('[data-testid="topology-zoom-fit"]').trigger('click');
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('100%');
    expect(viewport.scrollTop).toBe(0);
    expect(viewport.scrollLeft).toBe(0);
  });

  it('PR-MEMTOP-015: each panel instance keeps its own zoom', async () => {
    const wrapper = mount(TwoPanels, { props: { model } });
    const bars = wrapper.findAll('[data-testid="topology-zoom-in"]');
    await bars[0]!.trigger('click');
    const readouts = wrapper.findAll('[data-testid="topology-zoom-percent"]');
    expect(readouts[0]!.text()).toBe('150%');
    expect(readouts[1]!.text()).toBe('100%');
  });

  it('PR-MEMTOP-013: the diagram sits in a stage of its own, scaled by the zoom', async () => {
    // The ratio itself is CSS (`aspect-ratio` on the box and the stage, measured in the browser —
    // see the spec and tests/e2e/topology-zoom-geometry.spec.ts); jsdom has no layout, so what is
    // checkable here is that the stage is the diagram's own box between the window and the `svg`,
    // and that the zoom actually reaches it. The fit **frame** (PR-MEMTOP-013b) keeps that size
    // stable when classic scrollbars appear on the scrollport.
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    expect(wrapper.find('.pr-topo__frame').exists()).toBe(true);
    const root = wrapper.get('[data-testid="memory-topology-panel"]');
    const viewport = wrapper.get('[data-testid="topology-viewport"]');
    const stage = viewport.get('.pr-topo__stage');
    expect(stage.get('svg[role="img"]').attributes('viewBox')).toBe('16 16 416 391');
    const scale = () => root.attributes('style') ?? '';
    expect(scale()).toMatch(/--pr-topo-zoom:\s*1(\.0+)?(;|$)/);
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    expect(scale()).toMatch(/--pr-topo-zoom:\s*1\.5(;|$)/);
    await wrapper.get('[data-testid="topology-zoom-fit"]').trigger('click');
    expect(scale()).toMatch(/--pr-topo-zoom:\s*1(\.0+)?(;|$)/);
  });

  it('PR-MEMTOP-013: the fit box only scrolls past the fit, so the fitted state has no scrollbar', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const viewport = wrapper.get('[data-testid="topology-viewport"]');
    // 100% and below: the stage is at most the box, so there is nothing to scroll to.
    expect(viewport.classes()).not.toContain('pr-topo__viewport--pannable');
    await wrapper.get('[data-testid="topology-zoom-out"]').trigger('click');
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('67%');
    expect(viewport.classes()).not.toContain('pr-topo__viewport--pannable');
    // Past the fit the diagram is larger than its box, and panning is the platform's own scroll.
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    expect(viewport.classes()).toContain('pr-topo__viewport--pannable');
    // 适应窗口 puts it back to the non-scrolling fitted state.
    await wrapper.get('[data-testid="topology-zoom-fit"]').trigger('click');
    expect(viewport.classes()).not.toContain('pr-topo__viewport--pannable');
  });

  it('PR-MEMTOP-015: stepping back down to a fitted stop also restores the scroll origin', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const viewport = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]').element;
    const zoomIn = wrapper.get('[data-testid="topology-zoom-in"]');
    await zoomIn.trigger('click');
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    // Pan the zoomed diagram, then walk back down to 100% with the ladder — not with 适应窗口.
    viewport.scrollTop = 120;
    viewport.scrollLeft = 40;
    await wrapper.get('[data-testid="topology-zoom-out"]').trigger('click');
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('100%');
    expect(viewport.scrollTop).toBe(0);
    expect(viewport.scrollLeft).toBe(0);
  });

  it('PR-MEMTOP-018: a zoom step re-centres on the part that was under the middle', async () => {
    // jsdom has no layout, so the box's scroll geometry is stood in for. It is sized from the same
    // `--pr-topo-zoom` the stage is sized from, so the stub moves with the component's own scale —
    // which is also what makes the write-back assertion meaningful: the new `scrollWidth` has to be
    // read after the step, not carried over from before it.
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const root = wrapper.get('[data-testid="memory-topology-panel"]').element as HTMLElement;
    const el = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]').element;
    const scale = () =>
      Number(/--pr-topo-zoom:\s*([\d.]+)/.exec(root.getAttribute('style') ?? '')?.[1] ?? 1);
    const BOX = { w: 448, h: 423 };
    Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => BOX.w });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => BOX.h });
    Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => BOX.w * scale() });
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => BOX.h * scale() });

    // Fitted: the stage is the box, so the middle is the drawing's own middle — half of it.
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    // 0.5 × 672 − 224 and 0.5 × 634.5 − 211.5, i.e. half of each step's own overflow.
    expect(el.scrollLeft).toBeCloseTo(112, 6);
    expect(el.scrollTop).toBeCloseTo(105.75, 6);

    // Panned by hand, then stepped up to 225%: the fraction under the middle is what is kept, not
    // the offset — `(60 + 224) / 672` and `(100 + 211.5) / 634.5` of the new 1008 × 951.75 stage.
    el.scrollLeft = 60;
    el.scrollTop = 100;
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('225%');
    expect(el.scrollLeft).toBeCloseTo(202, 1);
    expect(el.scrollTop).toBeCloseTo(255.75, 1);
  });

  it('PR-MEMTOP-018: a box with no layout is left alone rather than centred on nothing', async () => {
    // The jsdom escape hatch, and the state every other test in this file runs in: no box means no
    // middle, no fraction to divide by, and — the part that matters — no `NaN` written to the offset
    // a later pan would then read as its origin.
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const el = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]').element;
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    expect(el.scrollLeft).toBe(0);
    expect(el.scrollTop).toBe(0);
  });

  it('PR-MEMTOP-019: a step tweens the painted scale, while the bar commits its stop at once', async () => {
    // Frames by hand here — the file's gear lands every step immediately — so the two halves of a
    // step can be seen apart: the stop the bar has committed to, and the scale painted between the
    // stop it left and the stop it is heading for.
    const queued: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queued.push(cb));
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const root = wrapper.get('[data-testid="memory-topology-panel"]');
    const viewport = wrapper.get('[data-testid="topology-viewport"]');
    const scale = () =>
      Number(/--pr-topo-zoom:\s*([\d.]+)/.exec(root.attributes('style') ?? '')?.[1] ?? 1);

    const frameStart = performance.now();
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    // Committed on the click, so the readout and the ladder ends do not lag the tween — while
    // `pannable` deliberately does: it reads the *painted* scale, because the box only becomes a
    // scroll container once the drawing actually overflows it (PR-MEMTOP-013).
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    expect(root.attributes('data-topo-zoom-animating')).toBe('true');
    // …while the painted scale is still the stop the step left, because no frame has run yet.
    expect(scale()).toBe(1);
    expect(viewport.classes()).not.toContain('pr-topo__viewport--pannable');

    // Half way (100 of the 200ms) the drawing is between the two stops — and the readout is not.
    queued.shift()!(frameStart + 100);
    await nextTick();
    expect(scale()).toBeGreaterThan(1);
    expect(scale()).toBeLessThan(1.5);
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    expect(viewport.classes()).toContain('pr-topo__viewport--pannable');

    // Landed: the painted scale *is* the committed stop, and the flag goes back down for the
    // browser tests that settle on it (PR-MEMTOP-019).
    while (queued.length) queued.shift()!(performance.now() + 10_000);
    await nextTick();
    expect(scale()).toBe(1.5);
    expect(root.attributes('data-topo-zoom-animating')).toBe('false');
  });

  it('PR-MEMTOP-019b: reduced motion lands the step on the click, without spending a frame', async () => {
    // `animateProgress` owns this rule (it is the same one the lane collapse rides), so what is
    // asserted here is the panel's side of it: the step is *landed*, not merely queued — no frame
    // is asked for at all, and the scale is the new stop by the time the click returns.
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const raf = vi.fn((cb: FrameRequestCallback) => {
      cb(performance.now() + 10_000);
      return 1;
    });
    vi.stubGlobal('requestAnimationFrame', raf);
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const root = wrapper.get('[data-testid="memory-topology-panel"]');
    const scale = () =>
      Number(/--pr-topo-zoom:\s*([\d.]+)/.exec(root.attributes('style') ?? '')?.[1] ?? 1);

    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    expect(scale()).toBe(1.5);
    expect(root.attributes('data-topo-zoom-animating')).toBe('false');
    expect(raf).not.toHaveBeenCalled();
  });
});

describe('MemoryTopologyPanel drag-to-pan (PR-MEMTOP-017)', () => {
  /** happy-dom has no layout: `getBoundingClientRect()` is all zeros and `clientWidth` is 0, so a
   *  press is given its box coordinates the way the component reads them — `clientX` against the
   *  border box — and the box's own size is stubbed where the test needs a scrollbar band. */
  function press(el: Element, type: string, init: PointerEventInit): void {
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, ...init }));
  }

  it('PR-MEMTOP-017: drags the diagram 1:1 with the pointer, past the fit only', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const viewport = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]');
    const el = viewport.element;

    // Fitted: the box is not a scroll container (PR-MEMTOP-013), so the drag has nowhere to go.
    press(el, 'pointerdown', { button: 0, clientX: 300, clientY: 300 });
    press(el, 'pointermove', { button: 0, buttons: 1, clientX: 260, clientY: 270 });
    press(el, 'pointerup', { button: 0, clientX: 260, clientY: 270 });
    expect(el.scrollLeft).toBe(0);
    expect(el.scrollTop).toBe(0);

    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    press(el, 'pointerdown', { button: 0, clientX: 300, clientY: 300 });
    await nextTick();
    expect(viewport.classes()).toContain('pr-topo__viewport--dragging');
    // 1:1 and in the pointer's direction: 40px left / 30px up moves the drawing with the cursor.
    press(el, 'pointermove', { button: 0, buttons: 1, clientX: 260, clientY: 270 });
    expect(el.scrollLeft).toBe(40);
    expect(el.scrollTop).toBe(30);

    // A grab from an already-panned origin, in two legs: every move applies the *whole* travel
    // from the press point to the origin that press captured, never a per-move delta. Both legs
    // stay inside the range, so this is what a browser does rather than a clamped hypothetical.
    el.scrollLeft = 100;
    press(el, 'pointerup', { button: 0, clientX: 260, clientY: 270 });
    press(el, 'pointerdown', { button: 0, clientX: 300, clientY: 300 });
    press(el, 'pointermove', { button: 0, buttons: 1, clientX: 320, clientY: 300 });
    expect(el.scrollLeft).toBe(80);
    press(el, 'pointermove', { button: 0, buttons: 1, clientX: 340, clientY: 300 });
    expect(el.scrollLeft).toBe(60);
    // The vertical origin is whatever the box was at the press — still 30 here, and the pointer
    // has not moved in y, so it stays there.
    expect(el.scrollTop).toBe(30);

    press(el, 'pointerup', { button: 0, clientX: 340, clientY: 300 });
    await nextTick();
    expect(viewport.classes()).not.toContain('pr-topo__viewport--dragging');
    // Released: the pan is over, and 适应窗口 still has the scroll origin to return to.
    press(el, 'pointermove', { button: 0, buttons: 1, clientX: 100, clientY: 100 });
    expect(el.scrollLeft).toBe(60);
    await wrapper.get('[data-testid="topology-zoom-fit"]').trigger('click');
    expect(el.scrollLeft).toBe(0);
    expect(el.scrollTop).toBe(0);
  });

  it('PR-MEMTOP-019: a drag during a step owns the offset, and the step re-anchors on it', async () => {
    // Frames by hand, so the step is still in flight when the pointer moves — the file's gear lands
    // every step inside the click, which is the one state this interaction cannot happen in.
    const queued: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queued.push(cb));
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const root = wrapper.get('[data-testid="memory-topology-panel"]').element as HTMLElement;
    const el = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]').element;
    // Laid out, and sized from the same scale the stage is (PR-MEMTOP-018's stand-in for jsdom),
    // so the placement maths below is exercised rather than skipped on a zero-sized box.
    const scale = () =>
      Number(/--pr-topo-zoom:\s*([\d.]+)/.exec(root.getAttribute('style') ?? '')?.[1] ?? 1);
    const BOX = { w: 448, h: 423 };
    Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => BOX.w });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => BOX.h });
    Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => BOX.w * scale() });
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => BOX.h * scale() });
    /** The middle of the box as a fraction of what it can scroll — what PR-MEMTOP-018 holds. */
    const middle = () => ({
      x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
    });

    // Half way through a step up: the drawing overflows its box, so there is a pan to make.
    const frameStart = performance.now();
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    queued.shift()!(frameStart + 100);
    await nextTick();
    expect(scale()).toBeGreaterThan(1);
    expect(scale()).toBeLessThan(1.5);
    expect(el.scrollLeft).toBeGreaterThan(0);

    // A drag from the middle takes the offset with it, 1:1, as it does outside a step.
    const beforeDrag = { left: el.scrollLeft, top: el.scrollTop };
    press(el, 'pointerdown', { button: 0, pointerId: 7, clientX: 200, clientY: 200 });
    press(el, 'pointermove', { button: 0, buttons: 1, pointerId: 7, clientX: 160, clientY: 170 });
    const dragged = middle();
    expect(el.scrollLeft).toBeCloseTo(beforeDrag.left + 40, 6);
    expect(el.scrollTop).toBeCloseTo(beforeDrag.top + 30, 6);
    // The drag moved the middle off the step's own anchor, which is what the frames below judge.
    expect(dragged.x).not.toBeCloseTo(0.5, 3);

    // A frame lands under the live pointer: the placement stands down rather than rubber-banding
    // the diagram back out from under the gesture (the offset the drag wrote is the offset kept).
    queued.shift()!(frameStart + 130);
    await nextTick();
    expect(el.scrollLeft).toBeCloseTo(beforeDrag.left + 40, 6);
    expect(el.scrollTop).toBeCloseTo(beforeDrag.top + 30, 6);

    // Released, the flight's remaining frames carry on from *that* middle — the arrow the pointer
    // handed over — instead of yanking the drawing back to the middle the step aimed at.
    press(el, 'pointerup', { button: 0, pointerId: 7, clientX: 160, clientY: 170 });
    queued.shift()!(frameStart + 160);
    await nextTick();
    const held = middle();
    expect(held.x).toBeCloseTo(dragged.x, 4);
    expect(held.y).toBeCloseTo(dragged.y, 4);

    // And the step still lands on its committed stop.
    while (queued.length) queued.shift()!(frameStart + 10_000);
    await nextTick();
    expect(scale()).toBe(1.5);
  });

  it('PR-MEMTOP-019: a wheel or a thumb during a step owns the offset too', async () => {
    // The third and fourth writers of `scrollLeft` / `scrollTop`: a wheel and a classic thumb are
    // the platform's own scroll, so unlike the drag there is no handler to hook — the box's `scroll`
    // event is the only notice the panel gets, and it is what has to re-read the anchor.
    const queued: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queued.push(cb));
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const root = wrapper.get('[data-testid="memory-topology-panel"]').element as HTMLElement;
    const el = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]').element;
    const scale = () =>
      Number(/--pr-topo-zoom:\s*([\d.]+)/.exec(root.getAttribute('style') ?? '')?.[1] ?? 1);
    const BOX = { w: 448, h: 423 };
    Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => BOX.w });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => BOX.h });
    Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => BOX.w * scale() });
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => BOX.h * scale() });
    const middle = () => ({
      x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
    });
    /** A user scroll: the write is the platform's, and only the event says so. */
    const userScroll = (left: number, top: number) => {
      el.scrollLeft = left;
      el.scrollTop = top;
      el.dispatchEvent(new Event('scroll'));
    };

    const frameStart = performance.now();
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    queued.shift()!(frameStart + 100);
    await nextTick();
    expect(scale()).toBeGreaterThan(1);

    // A wheel moves the box; the event re-reads the anchor, so the frames after it hold the middle
    // the wheel left rather than the one the step started with.
    userScroll(80, 90);
    const wheeled = middle();
    queued.shift()!(frameStart + 130);
    await nextTick();
    const held = middle();
    expect(held.x).toBeCloseTo(wheeled.x, 4);
    expect(held.y).toBeCloseTo(wheeled.y, 4);

    // The placement's own writes are not mistaken for a pan: they raise `scroll` too, and the offset
    // they leave is the one the anchor already asked for, so the step stays on it rather than
    // drifting to whatever the clamped read-back happens to be.
    queued.shift()!(frameStart + 160);
    await nextTick();
    expect(middle().x).toBeCloseTo(wheeled.x, 4);

    while (queued.length) queued.shift()!(frameStart + 10_000);
    await nextTick();
    expect(scale()).toBe(1.5);
  });

  it('PR-MEMTOP-023: a captured press on a unit box still selects it, and a drag does not', async () => {
    // Past the fit the press captures the pointer (PR-MEMTOP-017), which retargets `pointerup` —
    // and so the browser's `click` — to the viewport, where the box's own handler never runs. The
    // panel has to give the selection back out of `endPan`, or the six units are hover-only as soon
    // as the diagram is zoomed.
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model, selectableUnits: true, selectedUnit: 'ub' },
    });
    const viewport = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]');
    const box = wrapper.get('[data-testid="memory-unit-l0a"]').element;
    const el = viewport.element;
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');

    // A press and release on the same spot: the unit, not a pan.
    press(box, 'pointerdown', { button: 0, clientX: 300, clientY: 300 });
    press(box, 'pointerup', { button: 0, clientX: 301, clientY: 300 });
    expect(wrapper.emitted('open-memory-unit')).toEqual([['l0a']]);

    // A press that travels is a pan and stays one.
    press(box, 'pointerdown', { button: 0, clientX: 300, clientY: 300 });
    press(box, 'pointermove', { button: 0, buttons: 1, clientX: 260, clientY: 270 });
    press(box, 'pointerup', { button: 0, clientX: 260, clientY: 270 });
    expect(wrapper.emitted('open-memory-unit')).toHaveLength(1);
    expect(el.scrollLeft).toBe(40);

    // A press that drags away and comes *back* to its origin started a pan, so it stays one — the
    // release point alone would read as a click.
    press(box, 'pointerdown', { button: 0, clientX: 300, clientY: 300 });
    press(box, 'pointermove', { button: 0, buttons: 1, clientX: 180, clientY: 180 });
    press(box, 'pointermove', { button: 0, buttons: 1, clientX: 301, clientY: 300 });
    press(box, 'pointerup', { button: 0, clientX: 301, clientY: 300 });
    expect(wrapper.emitted('open-memory-unit')).toHaveLength(1);

    // A press on the diagram's own background is never a unit selection.
    press(el, 'pointerdown', { button: 0, clientX: 300, clientY: 300 });
    press(el, 'pointerup', { button: 0, clientX: 300, clientY: 300 });
    expect(wrapper.emitted('open-memory-unit')).toHaveLength(1);

    // At the fit there is no capture, so the box's own `click` is the selection — not this path.
    const fitted = mount(MemoryTopologyPanel, {
      props: { model, selectableUnits: true, selectedUnit: 'ub' },
    });
    const fittedBox = fitted.get('[data-testid="memory-unit-l0a"]').element;
    press(fittedBox, 'pointerdown', { button: 0, clientX: 300, clientY: 300 });
    press(fittedBox, 'pointerup', { button: 0, clientX: 300, clientY: 300 });
    expect(fitted.emitted('open-memory-unit')).toBeUndefined();
    await fitted.get('[data-testid="memory-unit-l0a"]').trigger('click');
    expect(fitted.emitted('open-memory-unit')).toEqual([['l0a']]);
  });

  it('PR-MEMTOP-017: a pointercancel ends the drag, as the platform sends one when it takes over', async () => {
    // Any platform takeover — a pen handed to the OS scroll, a browser gesture — cancels the
    // element's pointer, so the `grabbing` state must not survive it. (A finger never gets here:
    // `onPanStart` refuses touch, leaving it to the platform's own scroll.)
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const viewport = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]');
    const el = viewport.element;
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    press(el, 'pointerdown', { button: 0, clientX: 300, clientY: 300 });
    await nextTick();
    expect(viewport.classes()).toContain('pr-topo__viewport--dragging');
    press(el, 'pointercancel', { button: 0, clientX: 300, clientY: 300 });
    await nextTick();
    expect(viewport.classes()).not.toContain('pr-topo__viewport--dragging');
    press(el, 'pointermove', { button: 0, buttons: 1, clientX: 260, clientY: 300 });
    expect(el.scrollLeft).toBe(0);
  });

  it('PR-MEMTOP-017: a press on a scrollbar, a non-primary button, or a finger is not a pan', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    const el = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]').element;
    // A box with a size, as a laid-out one has. `clientWidth` is 0 without layout, which is why the
    // component skips its scrollbar check on a zero-sized box — the same escape hatch this needs.
    Object.defineProperty(el, 'clientWidth', { value: 380, configurable: true });
    Object.defineProperty(el, 'clientHeight', { value: 500, configurable: true });

    const viewport = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]');
    // Touch: left to the platform's own scroll. Not arming the gesture is what keeps its
    // `pointercancel` handover on time, and it keeps the `grabbing` cursor off a finger.
    press(el, 'pointerdown', { pointerType: 'touch', button: 0, clientX: 300, clientY: 300 });
    await nextTick();
    expect(viewport.classes()).not.toContain('pr-topo__viewport--dragging');
    press(el, 'pointermove', { pointerType: 'touch', button: 0, buttons: 1, clientX: 260, clientY: 270 });
    expect(el.scrollLeft).toBe(0);
    expect(el.scrollTop).toBe(0);

    // Middle button: the platform's own gesture space (autoscroll), never a pan.
    press(el, 'pointerdown', { button: 1, clientX: 300, clientY: 300 });
    press(el, 'pointermove', { button: 1, buttons: 4, clientX: 260, clientY: 270 });
    expect(el.scrollLeft).toBe(0);
    expect(el.scrollTop).toBe(0);

    // A classic bar sits past the client box; its press belongs to the platform's thumb.
    press(el, 'pointerdown', { button: 0, clientX: 396, clientY: 300 });
    press(el, 'pointermove', { button: 0, buttons: 1, clientX: 356, clientY: 270 });
    expect(el.scrollLeft).toBe(0);
    expect(el.scrollTop).toBe(0);

    // …and the drawing still drags in the same box — including while panned, where a test measured
    // against the content rather than the box would have read the press as a bar (see the component).
    el.scrollLeft = 100;
    press(el, 'pointerdown', { button: 0, clientX: 300, clientY: 300 });
    press(el, 'pointermove', { button: 0, buttons: 1, clientX: 280, clientY: 300 });
    expect(el.scrollLeft).toBe(120);
  });
});

describe('MemoryTopologyPanel wheel gestures (PR-MEMTOP-020)', () => {
  it('PR-MEMTOP-020: a continuous tick that would cross 100% lands on 100% first', () => {
    // Fast pinch (after ZOOM_WHEEL_DELTA_DOUBLE=100): 94% × 2^(120/100) ≈ 217 — must not skip fit.
    expect(continuousZoomFromDelta(94, -120)).toBe(100);
    expect(continuousZoomFromDelta(133, 120)).toBe(100);
    // Already at fit: the next tick may leave it.
    expect(continuousZoomFromDelta(100, -120)).toBeGreaterThan(100);
    expect(continuousZoomFromDelta(100, 120)).toBeLessThan(100);
    // A tick that stays on the same side of fit is unchanged.
    expect(continuousZoomFromDelta(80, -20)).toBeLessThan(100);
    expect(continuousZoomFromDelta(80, -20)).toBeGreaterThan(80);
  });

  it('PR-MEMTOP-020: wheel notches step the 1.5× ladder and tween like a bar step', async () => {
    const queued: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queued.push(cb));
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const root = wrapper.get('[data-testid="memory-topology-panel"]');
    const scale = () =>
      Number(/--pr-topo-zoom:\s*([\d.]+)/.exec(root.attributes('style') ?? '')?.[1] ?? 1);
    const target = nextZoom(100, 1); // 150

    const frameStart = performance.now();
    await wrapper.get('[data-testid="topology-viewport"]').trigger('wheel', {
      deltaY: -120,
      ctrlKey: true,
      clientX: 40,
      clientY: 40,
    });
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    expect(root.attributes('data-topo-zoom-animating')).toBe('true');
    expect(scale()).toBe(1);

    queued.shift()!(frameStart + 100);
    await nextTick();
    expect(scale()).toBeGreaterThan(1);
    expect(scale()).toBeLessThan(target / 100);

    while (queued.length) queued.shift()!(frameStart + 10_000);
    await nextTick();
    expect(scale()).toBe(1.5);
    expect(root.attributes('data-topo-zoom-animating')).toBe('false');

    // Next notch continues the ladder — not a continuous ≈2× jump.
    await wrapper.get('[data-testid="topology-viewport"]').trigger('wheel', {
      deltaY: -120,
      ctrlKey: true,
      clientX: 40,
      clientY: 40,
    });
    while (queued.length) queued.shift()!(performance.now() + 10_000);
    await nextTick();
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('225%');
  });

  it('PR-MEMTOP-020: fine trackpad pinch paints immediately, without a tween', async () => {
    const queued: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queued.push(cb));
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const root = wrapper.get('[data-testid="memory-topology-panel"]');
    const scale = () =>
      Number(/--pr-topo-zoom:\s*([\d.]+)/.exec(root.attributes('style') ?? '')?.[1] ?? 1);
    const dy = -(ZOOM_WHEEL_TWEEN_MIN_DELTA - 1);
    const target = continuousZoomFromDelta(100, dy);

    await wrapper.get('[data-testid="topology-viewport"]').trigger('wheel', {
      deltaY: dy,
      ctrlKey: true,
      clientX: 40,
      clientY: 40,
    });
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe(
      `${Math.round(target)}%`,
    );
    expect(scale()).toBeCloseTo(target / 100, 5);
    expect(root.attributes('data-topo-zoom-animating')).toBe('false');
    expect(queued).toHaveLength(0);
  });

  it('PR-MEMTOP-020: mouse-wheel notches use the ladder; plain wheel zooms with wheelGestures at any scale (#185)', async () => {
    const aside = mount(MemoryTopologyPanel, { props: { model } });
    const asideVp = aside.get('[data-testid="topology-viewport"]');
    expect(aside.get('[data-testid="topology-zoom-percent"]').text()).toBe('100%');

    await asideVp.trigger('wheel', { deltaY: -120, ctrlKey: true, clientX: 40, clientY: 40 });
    expect(aside.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');

    // Plain vertical must not steal aside column scroll.
    await asideVp.trigger('wheel', { deltaY: -120, clientX: 40, clientY: 40 });
    expect(aside.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    aside.unmount();

    const fs = mount(MemoryTopologyPanel, { props: { model, wheelGestures: true } });
    const fsVp = fs.get('[data-testid="topology-viewport"]');
    expect(fs.get('[data-testid="topology-zoom-percent"]').text()).toBe('100%');
    await fsVp.trigger('wheel', { deltaY: -120, ctrlKey: true, clientX: 40, clientY: 40 });
    expect(fs.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    await fsVp.trigger('wheel', { deltaY: 120, ctrlKey: true, clientX: 40, clientY: 40 });
    expect(fs.get('[data-testid="topology-zoom-percent"]').text()).toBe('100%');
    // Fullscreen: plain wheel zooms (wheelGestures; no aside column).
    await fs.get('[data-testid="topology-zoom-fit"]').trigger('click');
    await fsVp.trigger('wheel', { deltaY: -120, clientX: 40, clientY: 40 });
    expect(fs.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    // #185: plain wheel keeps zooming past the fit (pannable), not only the first notch.
    await fsVp.trigger('wheel', { deltaY: -120, clientX: 40, clientY: 40 });
    expect(fs.get('[data-testid="topology-zoom-percent"]').text()).toBe('225%');
    await fsVp.trigger('wheel', { deltaY: 120, clientX: 40, clientY: 40 });
    expect(fs.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    fs.unmount();
  });

  it('PR-MEMTOP-020: past the fit, Shift+wheel pans scrollLeft (aside host)', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    await wrapper.get('[data-testid="topology-zoom-in"]').trigger('click');
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    const viewport = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]');
    const el = viewport.element;
    Object.defineProperty(el, 'clientWidth', { configurable: true, value: 200 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(el, 'scrollWidth', { configurable: true, value: 400 });
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 400 });
    el.scrollLeft = 0;
    await viewport.trigger('wheel', { deltaY: 40, shiftKey: true, clientX: 40, clientY: 40 });
    expect(el.scrollLeft).toBe(40);
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
  });

  it('PR-MEMTOP-020: Ctrl+wheel keeps content under the cursor, not the box middle', async () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model } });
    const root = wrapper.get('[data-testid="memory-topology-panel"]').element as HTMLElement;
    const el = wrapper.get<HTMLElement>('[data-testid="topology-viewport"]').element;
    const scale = () =>
      Number(/--pr-topo-zoom:\s*([\d.]+)/.exec(root.getAttribute('style') ?? '')?.[1] ?? 1);
    const BOX = { w: 448, h: 423 };
    Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => BOX.w });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => BOX.h });
    Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => BOX.w * scale() });
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => BOX.h * scale() });
    el.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: BOX.w,
        bottom: BOX.h,
        width: BOX.w,
        height: BOX.h,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const ox = 80;
    const oy = 60;
    const nextPct = nextZoom(100, 1); // notch → 150%
    await wrapper.get('[data-testid="topology-viewport"]').trigger('wheel', {
      deltaY: -120,
      ctrlKey: true,
      clientX: ox,
      clientY: oy,
    });
    expect(wrapper.get('[data-testid="topology-zoom-percent"]').text()).toBe('150%');
    // At fit, fraction = ox / w; after ×s: scroll = ox·s − ox = ox·(s − 1).
    const s = nextPct / 100;
    expect(el.scrollLeft).toBeCloseTo(ox * (s - 1), 5);
    expect(el.scrollTop).toBeCloseTo(oy * (s - 1), 5);
    // Not the box-middle placement used by ladder bar clicks (half overflow at 150% ≈ 112).
    expect(el.scrollLeft).not.toBeCloseTo(112, 0);
  });
});

describe('MemoryTopologyPanel value fit (PR-MEMTOP-010)', () => {
  /** Natural widths measured in Chrome for this panel's type (6.3px/800, system sans). */
  const WIDTHS: Record<string, number> = {
    '504.00 GB/s': 43.19,
    '12.34 GB/s': 37.33,
    '1.56 GB/s': 32.75,
    '100.00%': 31.11,
  };

  /** jsdom has no SVG text metrics; stand in for the browser's `getComputedTextLength`. */
  function stubMetrics(): () => void {
    const proto = SVGTextElement.prototype as unknown as Record<string, unknown>;
    const had = Object.prototype.hasOwnProperty.call(proto, 'getComputedTextLength');
    const prev = proto.getComputedTextLength;
    proto.getComputedTextLength = function (this: SVGTextElement) {
      return WIDTHS[this.textContent ?? ''] ?? 20;
    };
    return () => {
      if (had) proto.getComputedTextLength = prev;
      else delete proto.getComputedTextLength;
    };
  }

  it('keeps the base size while a value fits its corridor', () => {
    expect(fitFontSize(37.33, 'l2-ub')).toBe(6.3); // 37.33 ≤ the link bound
    expect(fitFontSize(43.19, 'l2-l1-read')).toBe(6.3);
    expect(fitFontSize(31.11, 'l2-peak')).toBe(6.3); // `100.00%` inside the 40-unit pillar
    expect(fitFontSize(0, 'gm-l2-read')).toBe(6.3); // blank slot
  });

  it('keeps every slot bound inside its own corridor', () => {
    // Walls measured off the export at each slot's own height band; a value is centred on its
    // slot, so the nearer wall binds. This covers *every* slot: the row stack's inner corridors
    // are much tighter than the pillars' and once shared a single (too generous) default.
    const CORRIDORS: Record<string, [number, number, number]> = {
      // slot: [left wall, slot centre, right wall]
      'gm-l2-read': [55.75, 75.1, 94],
      'gm-l2-write': [55.75, 75.2, 94],
      'l2-ub': [133.75, 159.7, 188],
      'ub-l2': [133.75, 159.6, 188],
      'l2-l1-read': [133.75, 160.1, 188],
      'ub-vec': [315, 335.7, 356],
      'vec-ub': [315, 335.6, 356],
      'l1-l0a': [217, 239.1, 262],
      'l1-l0b': [217, 239.1, 262],
      'l0a-cube': [282, 300.9, 322],
      'l0b-cube': [282, 300.9, 322],
      'cube-l0c': [353, 373.6, 394],
      'l0c-ub': [334, 350.4, 367],
      'ub-l1': [356, 373.6, 394],
      'l2-peak': [94, 114.1, 133.75],
    };
    expect(Object.keys(SLOT_MAX_W).sort()).toEqual(Object.keys(CORRIDORS).sort());
    // The VEC frame's right wall (x356) is nearer than the UB wall for these two
    // slots: 2 × (356 − centre) − 2 air − 1.5 AA.
    expect(SLOT_MAX_W['ub-vec']).toBe(37.1);
    expect(SLOT_MAX_W['vec-ub']).toBe(37.3);
    expect(SLOT_MAX_W['l0c-ub']).toBe(29.3);
    expect(SLOT_MAX_W['ub-l1']).toBe(31.7);
    for (const [slot, [left, centre, right]] of Object.entries(CORRIDORS)) {
      const half = SLOT_MAX_W[slot]! / 2;
      expect(centre - half, `${slot} left`).toBeGreaterThanOrEqual(left);
      expect(centre + half, `${slot} right`).toBeLessThanOrEqual(right);
    }
  });

  it('PR-MEMTOP-030: nests equal SIMT and SIMD boxes inside the VEC frame', () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: {
        model: {
          ...model,
          plates: [
            { node: 'simt', label: '21.50%' },
            { node: 'vec', label: '6.72%' },
          ],
        },
      },
    });
    const frame = wrapper.get('[data-testid="vec-frame"] rect');
    expect(frame.attributes()).toMatchObject({
      x: '353',
      y: '293',
      width: '68',
      height: '83',
      fill: 'rgb(54,193,141)',
    });
    const fillOf = (id: string) => wrapper.get(`[data-testid="unit-control-${id}"] rect`);
    const simt = fillOf('simt');
    const simd = fillOf('vec');
    expect(simt.attributes('width')).toBe(simd.attributes('width'));
    expect(simt.attributes('height')).toBe(simd.attributes('height'));
    expect(simt.attributes('x')).toBe('361');
    expect(simd.attributes('x')).toBe('361');
    expect(simt.attributes('y')).toBe('302');
    expect(simd.attributes('y')).toBe('332');
    expect(simt.attributes('fill')).toBe('rgba(255, 255, 255, 0.2)');
    expect(simd.attributes('fill')).toBe('rgba(255, 255, 255, 0.2)');
    const frameRight = 353 + 68;
    const frameBottom = 293 + 83;
    for (const inner of [simt, simd]) {
      const x = Number(inner.attributes('x'));
      const y = Number(inner.attributes('y'));
      expect(x).toBeGreaterThan(353);
      expect(y).toBeGreaterThan(293);
      expect(x + Number(inner.attributes('width'))).toBeLessThan(frameRight);
      expect(y + Number(inner.attributes('height'))).toBeLessThan(frameBottom);
    }
    const innerCx = Number(simt.attributes('x')) + Number(simt.attributes('width')) / 2;
    expect(innerCx).toBeCloseTo(387.5, 5);
    const title = wrapper.get('[data-testid="unit-title-vec-frame"]');
    const match = (title.attributes('transform') ?? '').match(/translate\(([^ ]+) ([^)]+)\)/);
    expect(match).not.toBeNull();
    expect(Number(match![1]) + (396.065 + 15.784 / 2)).toBeCloseTo(387, 5);
    expect(Number(match![2]) + (331.539 + 6.057 / 2)).toBeCloseTo(368, 5);

    // Utilization percent sits under its word, inside that inner box.
    const titleY = (id: string, absY: number, absH: number) => {
      const ty = Number(
        (wrapper.get(`[data-testid="unit-title-${id}"]`).attributes('transform') ?? '')
          .match(/translate\([^ ]+ ([^)]+)\)/)?.[1],
      );
      return ty + absY + absH / 2;
    };
    const simtTitleY = titleY('simt', 313.539, 6.057);
    const simdTitleY = titleY('vec', 356.039, 6.057);
    const simtPctY = Number(wrapper.get('[data-testid="plate-simt-0"]').attributes('y'));
    const simdPctY = Number(wrapper.get('[data-testid="plate-vec-0"]').attributes('y'));
    expect(simtPctY).toBeGreaterThan(simtTitleY);
    expect(simdPctY).toBeGreaterThan(simdTitleY);
    expect(simtPctY).toBeGreaterThan(302);
    expect(simtPctY).toBeLessThan(329);
    expect(simdPctY).toBeGreaterThan(332);
    expect(simdPctY).toBeLessThan(359);

    // Right-pointing heads: local tip x=0.142, so tx − 0.142 is the tip. Each tip is on
    // the inner left edge, and its line centre falls inside the box it points at.
    const tipX = (id: string) => {
      const t = wrapper.get(`[data-testid="${id}"]`).attributes('transform') ?? '';
      const tx = Number(/matrix\(-1,0,0,1,([^,]+),/.exec(t)?.[1]);
      return tx - 0.142423;
    };
    const lineY = (id: string) => {
      const t = wrapper.get(`[data-testid="${id}"]`).attributes('transform') ?? '';
      return Number(/matrix\(-1,0,0,1,[^,]+,([^)]+)\)/.exec(t)?.[1]) + 3;
    };
    for (const id of ['vec-link-simt-a', 'vec-link-simt-b']) {
      expect(tipX(id), id).toBeCloseTo(361, 2);
      const y = lineY(id);
      expect(y, id).toBeGreaterThan(302);
      expect(y, id).toBeLessThan(329);
    }
    // The top SIMT↔SIMT link matches the SIMD link blue, shaft and both heads.
    const simdBlue = 'rgb(57,121,249)';
    expect(wrapper.get('[data-testid="vec-link-simt-a"]').attributes('fill')).toBe(simdBlue);
    expect(wrapper.get('[data-testid="vec-link-simt-a-left"]').attributes('fill')).toBe(simdBlue);
    const simtLine = wrapper.get('[data-testid="vec-link-simt-line"]');
    expect(simtLine.attributes('stroke')).toBe(simdBlue);
    expect(simtLine.attributes('transform')).toBe('matrix(-1,0,0,1,361,308)');
    // The cover that hides the old gray shaft stays clear of the inner SIMT stroke (outer edge x308),
    // so that stroke stays the box's only border and keeps one color all the way around.
    // The redrawn links overlap the UB heat-unit hit box, so they stay in the
    // pointer-transparent control group and do not take its hover or click.
    const overlay = wrapper.get('[data-testid="vec-link-overlay"]');
    expect(overlay.classes()).toContain('pr-topo__unit-control');
    for (const id of ['vec-link-simt-erase-ub', 'vec-link-simt-line', 'vec-link-simt-a-left']) {
      expect(overlay.find(`[data-testid="${id}"]`).exists()).toBe(true);
    }
    expect(Number(wrapper.get('[data-testid="vec-link-simt-erase-ub"]').attributes('x'))).toBeGreaterThan(308);
    expect(wrapper.find('[data-testid="vec-link-simt-border"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="vec-link-simt-b"]').attributes('fill')).toBe('rgb(128,128,128)');
    expect(tipX('vec-link-simd-in-head')).toBeCloseTo(361, 2);
    expect(lineY('vec-link-simd-in-head')).toBeCloseTo(342, 2);
    const simdIn = wrapper.get('[data-testid="vec-link-simd-in"]');
    expect(simdIn.attributes('transform')).toBe('matrix(-1,0,0,1,361,342)');
    const simdOut = wrapper.get('[data-testid="vec-link-simd-out"]');
    expect(simdOut.attributes('d')).toBe('M361 354L320 354');
    expect(Number(wrapper.get('[data-testid="edge-ub-vec-0"]').attributes('y'))).toBeCloseTo(337.8, 5);
    expect(Number(wrapper.get('[data-testid="edge-vec-ub-0"]').attributes('y'))).toBeCloseTo(349.8, 5);
    wrapper.unmount();
  });

  it('keeps every in-box badge bound inside its own unit box', () => {
    // The sketch's nine in-box badges; only the plated three get a slot (UI-49), and each has to
    // stay inside its own box wall — these are box interiors, not the corridors between pillars.
    // Walls are the painted box at each badge's height band: AIV × 2 `Scalar` x256–308,
    // nested SIMT and SIMD x361–414 (centre 387.5), AIC `Cube` x322–354.
    const BOXES: Record<TopologyPlateNodeId, [number, number, number]> = {
      aiv_scalar: [256, 282, 308],
      vec: [361, 387.5, 414],
      cube: [322, 338.1, 354],
      simt: [361, 387.5, 414],
      aic_scalar: [294, 310.05, 326],
      aiv_scalar_unit: [294, 310.05, 326],
    };
    expect(Object.keys(PLATE_MAX_W).sort()).toEqual(Object.keys(BOXES).sort());
    expect(Object.keys(PLATE_SLOTS).sort()).toEqual([...TOPOLOGY_PLATE_NODE_IDS].sort());
    for (const node of TOPOLOGY_PLATE_NODE_IDS) {
      const [left, centre, right] = BOXES[node];
      const half = PLATE_MAX_W[node] / 2;
      expect(centre - half, `${node} left`).toBeGreaterThanOrEqual(left);
      expect(centre + half, `${node} right`).toBeLessThanOrEqual(right);
    }
  });

  it('shrinks an in-box badge that outgrows its unit box', () => {
    // `100.00%` measures 31.11 units. The nested SIMT/SIMD and 52-wide UB Scalar boxes
    // keep the base size; Cube and the 32-wide scalar boxes still shrink.
    // Badges are not corridor values: they never consult `SLOT_MAX_W`.
    for (const node of ['vec', 'simt', 'aiv_scalar'] as const) {
      expect(fitFontSize(31.11, node, UNIT_FONT_PX, PLATE_MAX_W), node).toBe(UNIT_FONT_PX);
    }
    for (const node of ['cube', 'aic_scalar', 'aiv_scalar_unit'] as const) {
      expect(fitFontSize(31.11, node, UNIT_FONT_PX, PLATE_MAX_W), node).toBeLessThan(UNIT_FONT_PX);
      expect(fitFontSize(31.11, node, UNIT_FONT_PX, PLATE_MAX_W), node).toBeCloseTo(
        (PLATE_MAX_W[node]! / 31.11) * UNIT_FONT_PX,
        6,
      );
    }
    // A badge the box holds keeps the base size.
    expect(fitFontSize(15, 'vec', UNIT_FONT_PX, PLATE_MAX_W)).toBe(UNIT_FONT_PX);
  });

  it('shrinks a value that outgrows the tight GM↔L2 corridor', () => {
    const tight = SLOT_MAX_W['gm-l2-read']!;
    expect(fitFontSize(43.19, 'gm-l2-read')).toBeCloseTo((tight / 43.19) * 6.3, 6);
    expect(fitFontSize(37.33, 'gm-l2-write')).toBeLessThan(6.3);
  });

  it('shrinks a value that outgrows a tight row-stack corridor', () => {
    // 43.19 units overflows L0B↔Cube / Cube↔L0C / L1↔L0A, which the old single default let pass.
    // (Values this wide are real: the sample fixture's GM↔L2 label is already `504.00 GB/s`.)
    for (const slot of ['l0b-cube', 'cube-l0c', 'l1-l0a', 'ub-vec']) {
      expect(fitFontSize(43.19, slot), slot).toBeLessThan(6.3);
      expect(fitFontSize(43.19, slot), slot).toBeCloseTo((SLOT_MAX_W[slot]! / 43.19) * 6.3, 6);
    }
    // …and a 3-digit value alone is enough to overflow the tightest of them.
    expect(fitFontSize(41.7, 'l0b-cube')).toBeLessThan(6.3);
    expect(fitFontSize(41.7, 'l0b-cube')).toBeCloseTo((SLOT_MAX_W['l0b-cube']! / 41.7) * 6.3, 6);
    // While the wide pillar corridors still hold those values at full size.
    expect(fitFontSize(43.19, 'l2-ub')).toBe(6.3);
  });

  it('falls back to the tightest bound for a slot the table forgets', () => {
    const tightest = Math.min(...Object.values(SLOT_MAX_W));
    expect(DEFAULT_MAX_W).toBe(tightest);
    expect(fitFontSize(DEFAULT_MAX_W, 'nope')).toBe(6.3);
    expect(fitFontSize(DEFAULT_MAX_W + 1, 'nope')).toBeLessThan(6.3);
  });

  it('PR-MEMTOP-010: applies the fitted size only to the over-wide label', async () => {
    const restore = stubMetrics();
    try {
      const wrapper = mount(MemoryTopologyPanel, {
        props: {
          model: {
            ...model,
            edges: [
              { id: 'gm-l2-read', from: 'gm', to: 'l2', label: '504.00 GB/s' },
              { id: 'l2-ub', from: 'l2', to: 'ub', label: '1.56 GB/s' },
            ],
          },
        },
      });
      await nextTick();
      const wide = wrapper.get('[data-testid="edge-gm-l2-read-0"]');
      const fits = wrapper.get('[data-testid="edge-l2-ub-0"]');
      expect(wide.text()).toBe('504.00 GB/s');
      const px = /font-size:\s*([\d.]+)px/.exec(wide.attributes('style') ?? '')?.[1];
      expect(Number(px)).toBeCloseTo((SLOT_MAX_W['gm-l2-read']! / 43.19) * 6.3, 4);
      expect(fits.attributes('style') ?? '').not.toContain('font-size');
    } finally {
      restore();
    }
  });

  it('PR-MEMTOP-016: applies the fitted size to an over-wide in-box badge', async () => {
    const restore = stubMetrics();
    try {
      const wrapper = mount(MemoryTopologyPanel, {
        props: {
          model: {
            ...model,
            plates: [
              { node: 'vec', label: '100.00%' },
              { node: 'cube', label: '100.00%' },
            ],
          },
        },
      });
      await nextTick();
      const vec = wrapper.get('[data-testid="plate-vec-0"]');
      expect(vec.text()).toBe('100.00%');
      // The nested SIMD box holds `100.00%` at the base size.
      expect(vec.attributes('style') ?? '').not.toContain('font-size');
      const cube = wrapper.get('[data-testid="plate-cube-0"]');
      const px = /font-size:\s*([\d.]+)px/.exec(cube.attributes('style') ?? '')?.[1];
      expect(Number(px)).toBeCloseTo((PLATE_MAX_W['cube']! / 31.11) * UNIT_FONT_PX, 4);
    } finally {
      restore();
    }
  });
});

describe('MemoryTopologyPanel 对比基线 badges', () => {
  /** Current model: three plated units + an L2 peak (master slots). */
  const currentModel = {
    ...model,
    nodes: [
      ...model.nodes.map((n) => (n.id === 'l2' ? { ...n, peakPct: 0.6 } : n)),
      { id: 'vec', label: 'Vec' },
      { id: 'aiv_scalar', label: 'Scalar' },
    ],
    plates: [
      { node: 'aiv_scalar' as const, label: '33.24%', value: 33.24 },
      { node: 'vec' as const, label: '6.72%', value: 6.72 },
      { node: 'cube' as const, label: '51.40%', value: 51.4 },
    ],
  };

  /** Baseline: scalar rose, vec fell, cube equal; peak rose. */
  const baselineModel = {
    nodes: [{ id: 'l2', label: 'L2 Cache', peakPct: 5 }],
    edges: [],
    plates: [
      { node: 'aiv_scalar' as const, label: '40.00%', value: 40 },
      { node: 'vec' as const, label: '3.00%', value: 3 },
      { node: 'cube' as const, label: '51.40%', value: 51.4 },
    ],
  };

  it('PR-MEMTOP-031: Data Cache sits between the UB SIMT word and its percent', () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model: currentModel, baseline: baselineModel },
    });
    const sub = wrapper.get('[data-testid="unit-subtitle-aiv_scalar"]');
    expect(sub.text()).toBe('Data Cache');
    expect(wrapper.find('[data-testid="unit-subtitle-vec"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="unit-subtitle-simt"]').exists()).toBe(false);

    const box = wrapper.get('[data-testid="unit-control-aiv_scalar"]').find('rect');
    const boxY = Number(box.attributes('y'));
    const boxBottom = boxY + Number(box.attributes('height'));
    expect(Number(box.attributes('height'))).toBe(41);
    expect(Number(box.attributes('width'))).toBe(52);
    // The UB word's ink starts at y≈348.
    expect(boxBottom).toBeLessThan(348);

    const subY = Number(sub.attributes('y'));
    const pctY = Number(wrapper.get('[data-testid="plate-aiv_scalar-0"]').attributes('y'));
    // With a comparison badge the rows shrink to stay inside the box.
    expect(pctY - subY).toBeLessThanOrEqual(12);
    expect(pctY).toBeGreaterThan(subY);
    expect(subY).toBeGreaterThan(boxY);
    expect(pctY).toBeLessThan(boxBottom);

    const badge = wrapper.get('[data-testid="topo-diff-aiv_scalar-0"] rect');
    const badgeBottom = Number(badge.attributes('y')) + Number(badge.attributes('height'));
    expect(Number(badge.attributes('y'))).toBeGreaterThan(pctY);
    expect(badgeBottom).toBeLessThanOrEqual(boxBottom);
    wrapper.unmount();

    // The design card (no comparison badge) lays the three rows on the 12-unit pitch.
    const plain = mount(MemoryTopologyPanel, { props: { model: currentModel } });
    const plainTitleTy = Number(
      (plain.get('[data-testid="unit-title-aiv_scalar"]').attributes('transform') ?? '')
        .match(/translate\([^ ]+ ([^)]+)\)/)?.[1],
    );
    const plainTitleY = plainTitleTy + (306.039 + 6.057 / 2);
    const plainSubY = Number(plain.get('[data-testid="unit-subtitle-aiv_scalar"]').attributes('y'));
    const plainPctY = Number(plain.get('[data-testid="plate-aiv_scalar-0"]').attributes('y'));
    expect(plainSubY).toBeCloseTo(plainTitleY + 12, 5);
    expect(plainPctY).toBeCloseTo(plainSubY + 12, 5);
    plain.unmount();
  });

  it('PR-MEMTOP-024: no baseline paints zero badge nodes; edges are never badged', () => {
    const wrapper = mount(MemoryTopologyPanel, { props: { model: currentModel } });
    expect(wrapper.findAll('[data-testid^="topo-diff-"]')).toHaveLength(0);
    // The edge values still render, with no badge attached to any of them.
    expect(wrapper.find('[data-testid="edge-gm-l2-read-0"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('PR-MEMTOP-025: plate badges pair by node and use the numeric value', () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model: currentModel, baseline: baselineModel },
    });
    // Scalar fell against a higher baseline → green down; vec rose → red up; cube equal → none.
    expect(wrapper.get('[data-testid="topo-diff-aiv_scalar-0"]').classes()).toContain(
      'pr-topo__diff--decrease',
    );
    expect(wrapper.get('[data-testid="topo-diff-vec-0"]').classes()).toContain(
      'pr-topo__diff--increase',
    );
    expect(wrapper.find('[data-testid="topo-diff-cube-0"]').exists()).toBe(false);

    // A label-only plate has no comparable number → no badge.
    const labelOnly = mount(MemoryTopologyPanel, {
      props: {
        model: {
          ...currentModel,
          plates: [{ node: 'aiv_scalar', label: '33.24%' }],
        },
        baseline: baselineModel,
      },
    });
    expect(labelOnly.find('[data-testid="topo-diff-aiv_scalar-0"]').exists()).toBe(false);
    wrapper.unmount();
    labelOnly.unmount();
  });

  it('PR-MEMTOP-026: the L2 peak badge needs numeric peakPct on both sides', () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model: currentModel, baseline: baselineModel },
    });
    expect(wrapper.get('[data-testid="topo-diff-l2-peak"]').classes()).toContain(
      'pr-topo__diff--decrease',
    );

    // Current side falls back to the `l2-hit` string label → the string is never parsed.
    const fallback = mount(MemoryTopologyPanel, {
      props: {
        model: {
          ...currentModel,
          nodes: currentModel.nodes.map((n) => (n.id === 'l2' ? { id: 'l2', label: 'L2 Cache' } : n)),
          edges: [...model.edges, { id: 'l2-hit', from: 'l2', to: 'l1', label: '0.60%' }],
        },
        baseline: baselineModel,
      },
    });
    expect(fallback.find('[data-testid="topo-diff-l2-peak"]').exists()).toBe(false);
    wrapper.unmount();
    fallback.unmount();
  });

  it('PR-MEMTOP-027: the badge is an arrow-only circle centred under the value', async () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model: currentModel, baseline: baselineModel },
    });
    const scalar = wrapper.get('[data-testid="topo-diff-aiv_scalar-0"]');
    // Horizontally centred on the value's x; below the value; no inline numbers.
    const scalarValue = wrapper.get('[data-testid="plate-aiv_scalar-0"]');
    const sx = Number(scalarValue.attributes('x'));
    const sy = Number(scalarValue.attributes('y'));
    const rect = scalar.get('rect');
    expect(Number(rect.attributes('x')) + Number(rect.attributes('width')) / 2).toBeCloseTo(sx, 5);
    const scalarBadgeCy = Number(rect.attributes('y')) + Number(rect.attributes('height')) / 2;
    expect(scalarBadgeCy).toBeGreaterThan(sy);
    expect(scalarBadgeCy - sy).toBeLessThanOrEqual(12);
    expect(Number(rect.attributes('width'))).toBeCloseTo((4.7 * 4) / 3, 5);
    expect(scalar.find('text').exists()).toBe(false);
    // Full arrow path (shaft + head).
    expect(scalar.get('path').attributes('d')?.match(/M/g)).toHaveLength(2);
    // The Vec control's word + value + badge block is centred on its box's vertical centre.
    const vecBadgeRect = wrapper.get('[data-testid="topo-diff-vec-0"] rect');
    const vecBadgeCy =
      Number(vecBadgeRect.attributes('y')) + Number(vecBadgeRect.attributes('height')) / 2;
    const vecValueY = Number(wrapper.get('[data-testid="plate-vec-0"]').attributes('y'));
    expect(vecBadgeCy).toBeGreaterThan(vecValueY);
    expect(vecBadgeCy - vecValueY).toBeLessThanOrEqual(12);
    const vecTitleTy = Number(
      (wrapper.get('[data-testid="unit-title-vec"]').attributes('transform') ?? '')
        .match(/translate\([^ ]+ ([^)]+)\)/)?.[1],
    );
    const vecTitleY = vecTitleTy + (356.039 + 6.057 / 2);
    expect(
      (vecTitleY - 6.057 / 2 + (vecBadgeCy + (4.7 * 4) / 3 / 2)) / 2,
    ).toBeCloseTo(345.5, 5);
    // The peak badge anchors on the control's own centre.
    const peakRect = wrapper.get('[data-testid="topo-diff-l2-peak"] rect');
    expect(Number(peakRect.attributes('x')) + Number(peakRect.attributes('width')) / 2).toBeCloseTo(
      114,
      5,
    );

    // Chrome: white circle, tone-coloured arrow, no number text in the SVG.
    const src = (await import('./MemoryTopologyPanel.vue?raw')).default as string;
    expect(src).toMatch(/\.pr-topo__diff-box\s*\{[^}]*fill:\s*#ffffff/s);
    expect(src).toMatch(/\.pr-topo__diff-arrow\s*\{[^}]*stroke:\s*#88c858/s);
    expect(src).not.toMatch(/pr-topo__diff-text/);
    wrapper.unmount();
  });

  it('PR-MEMTOP-028: a baseline switch patches the same badge nodes in place', async () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model: currentModel, baseline: baselineModel },
    });
    const before = wrapper.get('[data-testid="topo-diff-aiv_scalar-0"]').element;
    await wrapper.setProps({
      baseline: {
        ...baselineModel,
        plates: [
          { node: 'aiv_scalar', label: '20.00%', value: 20 },
          { node: 'vec', label: '3.00%', value: 3 },
          { node: 'cube', label: '51.40%', value: 51.4 },
        ],
      },
    });
    const after = wrapper.get('[data-testid="topo-diff-aiv_scalar-0"]');
    expect(after.element).toBe(before);
    expect(after.classes()).toContain('pr-topo__diff--increase');
    // Equal baseline → the badge node disappears.
    await wrapper.setProps({
      baseline: {
        ...baselineModel,
        plates: [
          { node: 'aiv_scalar', label: '33.24%', value: 33.24 },
          { node: 'vec', label: '3.00%', value: 3 },
          { node: 'cube', label: '51.40%', value: 51.4 },
        ],
      },
    });
    expect(wrapper.find('[data-testid="topo-diff-aiv_scalar-0"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('PR-MEMTOP-029: the block hover column owns the popup for one or many baselines', async () => {
    const rowOf = (m: typeof baselineModel, label: string) => ({ label, model: m });
    const multi = mount(MemoryTopologyPanel, {
      props: {
        model: currentModel,
        baseline: baselineModel,
        baselineRows: [
          rowOf(baselineModel, '基线 1'),
          rowOf(
            {
              ...baselineModel,
              plates: [
                { node: 'aiv_scalar', label: '50.00%', value: 50 },
                { node: 'vec', label: '3.00%', value: 3 },
                { node: 'cube', label: '51.40%', value: 51.4 },
              ],
            },
            '基线 2',
          ),
        ],
      },
    });
    // ONE hover column over the painted rows: entering it anywhere opens the
    // popup and moving between the title, value and badge never re-enters the
    // target (no flicker).
    const hit = multi.get('[data-testid="topo-hit-aiv_scalar-0"]');
    await hit.trigger('pointerenter');
    const tip = document.querySelector('[data-testid="topology-compare-tip"]');
    expect(tip).not.toBeNull();
    const rows = [...tip!.querySelectorAll('[data-testid^="topology-compare-tip-row-"]')];
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('33.24%');
    expect(rows[1].textContent).toContain('基线 1');
    expect(rows[1].textContent).toContain('40.00%');
    expect(rows[1].textContent).toContain('6.76%');
    expect(rows[2].textContent).toContain('50.00%');
    await hit.trigger('pointerleave');
    expect(document.querySelector('[data-testid="topology-compare-tip"]')).toBeNull();
    // The hover column is a separate invisible rect; the control group itself
    // stays pointer-transparent, so the heat unit under it keeps its hover and
    // click (PR-MEMTOP-021). Without a comparison no column exists at all.
    expect(multi.get('[data-testid="unit-control-aiv_scalar"]').classes()).not.toContain(
      'pr-topo__unit-control--live',
    );
    expect(hit.classes()).toContain('pr-topo__unit-hit');
    const plain = mount(MemoryTopologyPanel, { props: { model: currentModel } });
    expect(plain.find('[data-testid="topo-hit-aiv_scalar-0"]').exists()).toBe(false);
    plain.unmount();
    const src = (await import('./MemoryTopologyPanel.vue?raw')).default as string;
    // The cover/group never takes the pointer; only the hover column does.
    expect(src).toMatch(/\.pr-topo__unit-control \{\s*pointer-events: none;/s);
    expect(src).toMatch(/\.pr-topo__unit-hit \{\s*pointer-events: all;/s);
    expect(src).not.toMatch(/unit-control--live|pr-topo__pct--live|pr-topo__title--live/);
    multi.unmount();

    // A single baseline row still opens the popup (the SVG badge has no numbers).
    const single = mount(MemoryTopologyPanel, {
      props: {
        model: currentModel,
        baseline: baselineModel,
        baselineRows: [rowOf(baselineModel, '基线 1')],
      },
    });
    await single.get('[data-testid="topo-hit-aiv_scalar-0"]').trigger('pointerenter');
    const oneTip = document.querySelector('[data-testid="topology-compare-tip"]');
    expect(oneTip).not.toBeNull();
    expect(oneTip!.querySelectorAll('[data-testid^="topology-compare-tip-row-"]')).toHaveLength(2);
    single.unmount();
    document.querySelector('[data-testid="topology-compare-tip"]')?.remove();
  });

  it('PR-MEMTOP-029: a zero primary delta still carries the hover column and the row alignment', async () => {
    // Row 0 equals the current value (no inline badge); row 1 differs. The
    // hover column must still exist so row 1 is reachable, and the equal row in
    // the popup must keep the shared value column (the current-row class is
    // index-based, never tone-based).
    const same = {
      ...currentModel,
      plates: currentModel.plates!.map((p) => ({ ...p })),
    };
    const other = {
      ...currentModel,
      plates: currentModel.plates!.map((p) =>
        p.node === 'aiv_scalar'
          ? { node: p.node, label: '43.24%', value: (p.value ?? 0) + 10 }
          : { ...p },
      ),
    };
    const wrapper = mount(MemoryTopologyPanel, {
      props: {
        model: currentModel,
        baseline: same,
        baselineRows: [
          { label: '基线 1', model: same },
          { label: '基线 2', model: other },
        ],
      },
    });
    // No inline badge for the equal row 0…
    expect(wrapper.find('[data-testid="topo-diff-aiv_scalar-0"]').exists()).toBe(false);
    // …but the hover column exists and opens the popup with every row.
    const hit = wrapper.get('[data-testid="topo-hit-aiv_scalar-0"]');
    await hit.trigger('pointerenter');
    await nextTick();
    const tip = () => document.querySelector('[data-testid="topology-compare-tip"]');
    expect(tip()).not.toBeNull();
    const rows = [...tip()!.querySelectorAll('[data-testid^="topology-compare-tip-row-"]')];
    expect(rows).toHaveLength(3);
    // Only the FIRST row is the current row; a zero-delta baseline row keeps
    // the shared value column.
    expect(rows[0].classList.contains('pr-topo-compare-tip__row--current')).toBe(true);
    expect(rows[1].classList.contains('pr-topo-compare-tip__row--current')).toBe(false);
    expect(rows[2].classList.contains('pr-topo-compare-tip__row--current')).toBe(false);

    // The fixed popup cannot follow the user's own scroll/zoom or a resize: it
    // closes on the wheel gesture (not on a programmatic scroll-into-view,
    // which dispatches `scroll` and must not kill the fresh hover).
    window.dispatchEvent(new WheelEvent('wheel'));
    await nextTick();
    expect(tip()).toBeNull();
    await hit.trigger('pointerenter');
    await nextTick();
    expect(tip()).not.toBeNull();
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(tip()).toBeNull();
    wrapper.unmount();
  });

  it('PR-MEMTOP-029: a no-badge hover column omits the badge width and extent', () => {
    const same = {
      ...currentModel,
      plates: currentModel.plates!.map((p) => ({ ...p })),
    };
    const wrapper = mount(MemoryTopologyPanel, {
      props: {
        model: currentModel,
        baseline: same,
        baselineRows: [{ label: '基线 1', model: same }],
      },
    });
    expect(wrapper.find('[data-testid="topo-diff-vec-0"]').exists()).toBe(false);
    const hit = wrapper.get('[data-testid="topo-hit-vec-0"]');
    const value = wrapper.get('[data-testid="plate-vec-0"]');
    const valueY = Number(value.attributes('y'));
    const hitY = Number(hit.attributes('y'));
    const hitBottom = hitY + Number(hit.attributes('height'));
    // Without a badge the column stops at the value row, not one badge pitch lower.
    expect(hitBottom).toBeCloseTo(valueY + 3, 5);
    // And its width is the value fallback plus padding, not badge-inflated.
    expect(Number(hit.attributes('width'))).toBeCloseTo(24 + 4, 5);
    wrapper.unmount();
  });

  it('PR-MEMTOP-027: badge controls carry no native <title> (the popup is the only tooltip)', () => {
    const wrapper = mount(MemoryTopologyPanel, {
      props: { model: currentModel, baseline: baselineModel },
    });
    const badge = wrapper.get('[data-testid="topo-diff-aiv_scalar-0"]');
    // The native SVG title would paint a second, OS-styled tooltip beside the
    // custom popup. The hidden summary carries the same direction + delta.
    expect(badge.find('title').exists()).toBe(false);
    expect(wrapper.get('.pr-topo__sr').text()).toMatch(
      /(增加|减少|Increased|Decreased) \d+(\.\d+)?%/,
    );
    wrapper.unmount();
  });
});
