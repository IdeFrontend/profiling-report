import { afterEach, describe, expect, it } from 'vitest';
import {
  colorForCounterProcess,
  colorForThread,
  counterSeriesColor,
  counterTrackSeriesColor,
  eventFill,
  eventStateOf,
  labelColorOn,
  LANE_COLOR_HEX,
  LANE_COLOR_HEX_LIGHT,
  laneColorKey,
  ICACHE_MISS_COLOR,
  isIcacheMissEvent,
  COUNTER_LEGEND_HEX,
  MEMORY_UTIL_BYTES_COLOR,
  MEMORY_UTIL_COUNTER_COLOR,
  AICORE_LANE_HEX,
  AICORE_LANE_HEX_LIGHT,
  occupancyBarColor,
  SOL_FILL_HEX,
  overviewSeriesStroke,
  overviewStrokeHex,
  OVERVIEW_CUBE_STROKE,
  OVERVIEW_STROKE_LIFT_L,
  setLaneColorTheme,
} from '../../src/domain/laneColors';
import { hexToOklch, oklchToHex } from '../../src/domain/oklch';

afterEach(() => {
  setLaneColorTheme('dark');
});

const L = (hex: string): number => hexToOklch(hex)!.L;
const C = (hex: string): number => hexToOklch(hex)!.C;

describe('oklch', () => {
  it('round-trips every lane colour back to itself', () => {
    for (const [key, hex] of Object.entries(LANE_COLOR_HEX)) {
      expect(oklchToHex(hexToOklch(hex)!), key).toBe(hex.toLowerCase());
    }
  });

  it('anchors on known values', () => {
    expect(L('#ffffff')).toBeCloseTo(1, 3);
    expect(L('#000000')).toBeCloseTo(0, 3);
    expect(C('#808080')).toBeCloseTo(0, 3);
    expect(oklchToHex({ L: 1, C: 0, h: 0 })).toBe('#ffffff');
  });

  it('gives up chroma, not lightness or hue, when asked for a colour outside sRGB', () => {
    const base = hexToOklch('#985000')!;
    // Way beyond what sRGB holds at this lightness.
    const clipped = hexToOklch(oklchToHex({ L: 0.9, C: 0.4, h: base.h }))!;
    expect(clipped.L).toBeCloseTo(0.9, 2);
    expect(clipped.h).toBeCloseTo(base.h, 1);
    expect(clipped.C).toBeLessThan(0.4);
  });

  it('rejects anything that is not a 6-digit hex', () => {
    expect(hexToOklch('#abc')).toBeNull();
    expect(hexToOklch('var(--pr-color-cube)')).toBeNull();
  });
});

describe('eventFill', () => {
  it('offsets every lane colour by the state deltas, in perceptual lightness', () => {
    for (const [key, base] of Object.entries(LANE_COLOR_HEX)) {
      const l0 = L(base);
      expect(eventFill(base, 'normal'), key).toBe(base);
      // 8-bit output, so allow a quantisation wobble but not a drifting step.
      expect(L(eventFill(base, 'hover')) - l0, `${key} hover`).toBeCloseTo(0.33, 2);
      expect(L(eventFill(base, 'selected')) - l0, `${key} selected`).toBeCloseTo(0.33, 2);
    }
  });

  it('shares lightness between hover and selected; chroma carries the distinction', () => {
    for (const [key, base] of Object.entries(LANE_COLOR_HEX)) {
      expect(L(eventFill(base, 'selected')) - L(eventFill(base, 'hover')), key).toBeCloseTo(0, 2);
    }
  });

  it('lifts chroma on selected only, where the gamut allows it', () => {
    // A hue with headroom at high lightness; the oranges clip and are covered above.
    const base = LANE_COLOR_HEX.scalar;
    expect(C(eventFill(base, 'hover'))).toBeCloseTo(C(base), 2);
    expect(C(eventFill(base, 'selected'))).toBeGreaterThan(C(base));
  });

  it('passes through anything that is not a 6-digit hex', () => {
    expect(eventFill('var(--pr-color-cube)', 'hover')).toBe('var(--pr-color-cube)');
    expect(eventFill('#abc', 'selected')).toBe('#abc');
  });

  it('darkens 1230 light pastels on hover instead of washing to white', () => {
    const base = LANE_COLOR_HEX_LIGHT.vector;
    expect(L(base)).toBeGreaterThan(0.7);
    expect(L(eventFill(base, 'hover'))).toBeLessThan(L(base));
    expect(L(eventFill(base, 'selected'))).toBeLessThan(L(base));
  });
});

describe('light lane palette (#395)', () => {
  it('setLaneColorTheme flips colorForThread to 1230 PIPE pastels', () => {
    expect(colorForThread('Core0.Vec0/PIPE_V')).toBe(LANE_COLOR_HEX.vector);
    setLaneColorTheme('light');
    expect(colorForThread('Core0.Vec0/PIPE_V')).toBe(LANE_COLOR_HEX_LIGHT.vector);
    expect(colorForThread('Core0.Cube/MTE2')).toBe(LANE_COLOR_HEX_LIGHT.mte2);
    expect(colorForThread('SCALAR')).toBe(LANE_COLOR_HEX_LIGHT.scalar);
    expect(colorForThread('CUBE')).toBe(LANE_COLOR_HEX_LIGHT.cube);
  });

  it('explicit theme wins over the module-global palette', () => {
    setLaneColorTheme('light');
    expect(colorForThread('Core0.Vec0/PIPE_V', 'dark')).toBe(LANE_COLOR_HEX.vector);
    expect(overviewSeriesStroke('VECTOR', 'dark')).not.toBe(overviewSeriesStroke('VECTOR', 'light'));
    setLaneColorTheme('dark');
    expect(colorForThread('Core0.Vec0/PIPE_V', 'light')).toBe(LANE_COLOR_HEX_LIGHT.vector);
  });

  it('LANE_COLOR_HEX_LIGHT covers every dark key', () => {
    for (const key of Object.keys(LANE_COLOR_HEX) as (keyof typeof LANE_COLOR_HEX)[]) {
      expect(LANE_COLOR_HEX_LIGHT[key]).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it('summary / selection-muted greys flip with setLaneColorTheme', async () => {
    const {
      summaryEventFill,
      summaryLabelColor,
      selectionMutedFill,
      selectionMutedLabel,
      SUMMARY_EVENT_FILL,
      SUMMARY_EVENT_FILL_LIGHT,
      SUMMARY_LABEL_COLOR,
      SUMMARY_LABEL_COLOR_LIGHT,
      SELECTION_MUTED_FILL,
      SELECTION_MUTED_FILL_LIGHT,
      SELECTION_MUTED_LABEL,
      SELECTION_MUTED_LABEL_LIGHT,
    } = await import('../../src/swimlane/layout');
    expect(summaryEventFill()).toBe(SUMMARY_EVENT_FILL);
    expect(summaryLabelColor()).toBe(SUMMARY_LABEL_COLOR);
    expect(selectionMutedFill()).toBe(SELECTION_MUTED_FILL);
    expect(selectionMutedLabel()).toBe(SELECTION_MUTED_LABEL);

    setLaneColorTheme('light');
    expect(summaryEventFill()).toBe(SUMMARY_EVENT_FILL_LIGHT);
    expect(summaryLabelColor()).toBe(SUMMARY_LABEL_COLOR_LIGHT);
    expect(selectionMutedFill()).toBe(SELECTION_MUTED_FILL_LIGHT);
    expect(selectionMutedLabel()).toBe(SELECTION_MUTED_LABEL_LIGHT);
    expect(SUMMARY_EVENT_FILL_LIGHT.toLowerCase()).toBe('#d0d0d0');
  });

  it('light → dark restores the pre-#395 dark palette and overview lifts', () => {
    // Historical dark hexes (930 / #267) — must not drift when light ships.
    expect(LANE_COLOR_HEX).toEqual({
      cube: '#007084',
      vector: '#007464',
      mte1: '#885C00',
      mte2: '#985000',
      mte3: '#A44830',
      fixp: '#586C0C',
      scalar: '#1A743E',
      'icache-read': '#3D64AD',
      'icache-slot': '#6B5B9A',
      default: '#606060',
    });

    setLaneColorTheme('light');
    expect(colorForThread('VECTOR')).toBe(LANE_COLOR_HEX_LIGHT.vector);

    setLaneColorTheme('dark');
    expect(colorForThread('VECTOR')).toBe(LANE_COLOR_HEX.vector);
    expect(colorForThread('MTE2')).toBe(LANE_COLOR_HEX.mte2);
    expect(colorForThread('SCALAR')).toBe(LANE_COLOR_HEX.scalar);
    expect(colorForThread('CUBE')).toBe(LANE_COLOR_HEX.cube);
    expect(overviewSeriesStroke('VECTOR').toLowerCase()).toBe('#56b19f');
    // Dark hover still lifts (does not take the pastel darken path).
    expect(L(eventFill(LANE_COLOR_HEX.vector, 'hover')) - L(LANE_COLOR_HEX.vector)).toBeCloseTo(
      0.33,
      2,
    );
  });
});

describe('labelColorOn', () => {
  it('flips at L 0.6 rather than per state', () => {
    expect(labelColorOn('#000000')).toBe('#ffffff');
    expect(labelColorOn('#ffffff')).toBe('#000000');
    for (const [key, base] of Object.entries(LANE_COLOR_HEX)) {
      for (const state of ['normal', 'hover', 'selected'] as const) {
        const fill = eventFill(base, state);
        const expected = L(fill) > 0.6 ? '#000000' : '#ffffff';
        expect(labelColorOn(fill), `${key}/${state}`).toBe(expected);
      }
    }
  });

  it('inverts on hover, because both lifts clear the threshold', () => {
    // Accepted, not overlooked. Holding hover below the flip is what made it too weak to
    // notice; if a lane ever stops flipping, its hover has drifted back down there.
    for (const [key, base] of Object.entries(LANE_COLOR_HEX)) {
      expect(labelColorOn(eventFill(base, 'normal')), `${key}/normal`).toBe('#ffffff');
      expect(labelColorOn(eventFill(base, 'hover')), `${key}/hover`).toBe('#000000');
      expect(labelColorOn(eventFill(base, 'selected')), `${key}/selected`).toBe('#000000');
    }
  });
});

describe('eventStateOf', () => {
  it('ranks selected over hover', () => {
    expect(eventStateOf('a', 'a', 'a')).toBe('selected');
    expect(eventStateOf('a', null, 'a')).toBe('hover');
    expect(eventStateOf('a', 'b', 'c')).toBe('normal');
  });

  it('PR-CANVAS-099: multi-selected ids rank as selected', () => {
    const multi = new Set(['b']);
    expect(eventStateOf('b', null, null, multi)).toBe('selected');
    expect(eventStateOf('b', null, 'b', multi)).toBe('selected');
    expect(eventStateOf('a', null, null, multi)).toBe('normal');
    expect(eventStateOf('a', null, 'a', multi)).toBe('hover');
  });
});

describe('laneColorKey', () => {
  it('matches CoreN.*/PIPE on the pipe suffix (not Core/Vec tokens)', () => {
    expect(laneColorKey('Core0.Vec0/MTE3')).toBe('mte3');
    expect(laneColorKey('Core0.Vec0/ALL')).toBe('default');
    expect(laneColorKey('Core0.Cube/ALL')).toBe('default');
    expect(laneColorKey('Core0.Cube/FLOWCTRL')).toBe('default');
    expect(laneColorKey('Core0.Cube/CACHEMISS')).toBe('default');
    expect(laneColorKey('Core0.Cube/SCALAR')).toBe('scalar');
    expect(laneColorKey('Core0.Cube/CUBE')).toBe('cube');
  });

  it('keeps AIV pipe-state names intact (no Core*.*/PIPE suffix rule)', () => {
    expect(laneColorKey('AIV0/PIPE_V/status')).toBe('vector');
    expect(laneColorKey('AIV0/PIPE_S/status')).toBe('scalar');
  });

  it('maps ICACHE_READ / ICACHE_SLOT lanes (not CACHEMISS)', () => {
    expect(laneColorKey('ICACHE_READ')).toBe('icache-read');
    expect(laneColorKey('ICACHE_SLOT')).toBe('icache-slot');
    expect(laneColorKey('Core0.Cube/ICACHE_READ')).toBe('icache-read');
    expect(laneColorKey('Core0.Cube/ICACHE_SLOT')).toBe('icache-slot');
    expect(LANE_COLOR_HEX['icache-read']).toBe('#3D64AD');
    expect(LANE_COLOR_HEX['icache-slot']).toBe('#6B5B9A');
    // CACHEMISS must stay default — substring must not collide with ICACHE_*.
    expect(laneColorKey('Core0.Cube/CACHEMISS')).toBe('default');
  });
});

describe('colorForCounterProcess', () => {
  it('maps memory / PUSHQ / unit charts to the 1230 ColorLegend hues', () => {
    expect(colorForCounterProcess('AIV0_UB_UTILIZATION (memory_utilization)')).toBe(
      MEMORY_UTIL_COUNTER_COLOR,
    );
    expect(colorForCounterProcess('AIC_L0A_UTILIZATION (memory_utilization)')).toBe(
      MEMORY_UTIL_COUNTER_COLOR,
    );
    expect(counterTrackSeriesColor('AIV0_UB_UTILIZATION (memory_utilization)', 1)).toBe(
      MEMORY_UTIL_BYTES_COLOR,
    );
    expect(
      counterTrackSeriesColor(
        'AIV0_UB_UTILIZATION (memory_utilization)',
        0,
        'dark',
        'Using Bytes (KB)',
      ),
    ).toBe(MEMORY_UTIL_BYTES_COLOR);
    expect(colorForCounterProcess('AIV0_PUSHQ_ISSUE_QUEUE_UTILIZATION (issue_queue_utilization)')).toBe(
      COUNTER_LEGEND_HEX.issueQueue,
    );
    expect(colorForCounterProcess('AIV0_PUSHQ_EXEC_QUEUE_UTILIZATION (simd_post)')).toBe(
      COUNTER_LEGEND_HEX.execQueue,
    );
    expect(colorForCounterProcess('AIV0_UNIT_UTILIZATION (unit_utilization)')).toBe(
      COUNTER_LEGEND_HEX.unitUtilization,
    );
    expect(colorForCounterProcess('AIC_MTE2_EXEC_QUEUE_UTILIZATION (mte2_post)')).toBe(
      LANE_COLOR_HEX.mte2,
    );
    expect(colorForCounterProcess('AIC_CUBE_ISSUE_QUEUE_UTILIZATION (cube_post)')).toBe(
      LANE_COLOR_HEX.cube,
    );
    expect(colorForCounterProcess('AIC_FIXP_ISSUE_QUEUE_UTILIZATION (fixp_post)')).toBe(
      LANE_COLOR_HEX.fixp,
    );
    expect(MEMORY_UTIL_COUNTER_COLOR).toBe(COUNTER_LEGEND_HEX.utilizationPct);
    expect(MEMORY_UTIL_BYTES_COLOR).toBe(COUNTER_LEGEND_HEX.usingBytes);
    expect(MEMORY_UTIL_COUNTER_COLOR).not.toBe(SOL_FILL_HEX.memory);
    expect(occupancyBarColor('AIC')).toBe(AICORE_LANE_HEX.aic);
    expect(occupancyBarColor('AIV0')).toBe(AICORE_LANE_HEX.aiv0);
    expect(occupancyBarColor('AIV1')).toBe(AICORE_LANE_HEX.aiv1);
    expect(occupancyBarColor('AIV0')).not.toBe(occupancyBarColor('AIV1'));
    expect(occupancyBarColor('AIC', 'light')).toBe(AICORE_LANE_HEX_LIGHT.aic);
    expect(occupancyBarColor('AIV0', 'light')).toBe(AICORE_LANE_HEX_LIGHT.aiv0);
    expect(occupancyBarColor('AIV1', 'light')).toBe(AICORE_LANE_HEX_LIGHT.aiv1);
  });
});

describe('counterSeriesColor', () => {
  it('dark: later series lift lightness', () => {
    const base = LANE_COLOR_HEX.vector;
    expect(counterSeriesColor(base, 0, 'dark')).toBe(base);
    expect(L(counterSeriesColor(base, 1, 'dark'))).toBeGreaterThan(L(base));
  });

  it('light: later series deepen pastels instead of washing out', () => {
    const base = LANE_COLOR_HEX_LIGHT.vector;
    const s1 = counterSeriesColor(base, 1, 'light');
    expect(L(s1)).toBeLessThan(L(base) - 0.15);
    expect(L(s1)).toBeGreaterThanOrEqual(0.38);
    const s2 = counterSeriesColor(base, 2, 'light');
    expect(L(s2)).toBeLessThanOrEqual(L(s1));
  });

  it('counterTrackSeriesColor tracks theme on PUSHQ base', () => {
    const name = 'AIV0_PUSHQ_EXEC_QUEUE_UTILIZATION (simd_post)';
    expect(counterTrackSeriesColor(name, 0, 'light')).toBe(COUNTER_LEGEND_HEX.execQueue);
    expect(counterTrackSeriesColor(name, 1, 'light')).not.toBe(COUNTER_LEGEND_HEX.execQueue);
  });
});

describe('overviewStrokeHex', () => {
  it('lifts dark pipe bases by OVERVIEW_STROKE_LIFT_L in OKLCH', () => {
    setLaneColorTheme('dark');
    for (const [key, base] of Object.entries(LANE_COLOR_HEX)) {
      if (key === 'cube') continue; // series path uses dedicated accent
      const lifted = overviewStrokeHex(base);
      expect(L(lifted) - L(base), key).toBeCloseTo(OVERVIEW_STROKE_LIFT_L, 2);
    }
  });

  it('deepens light pastel bases so strokes stay visible on white track', () => {
    setLaneColorTheme('light');
    for (const [key, base] of Object.entries(LANE_COLOR_HEX_LIGHT)) {
      if (key === 'cube' || key === 'default') continue;
      if (L(base) <= 0.55) continue;
      const stroked = overviewStrokeHex(base);
      expect(L(stroked), key).toBeLessThan(L(base) - 0.2);
      expect(L(stroked), key).toBeGreaterThanOrEqual(0.38);
    }
  });

  it('leaves already-bright accents alone (dark)', () => {
    setLaneColorTheme('dark');
    expect(overviewStrokeHex('#B868F8')).toBe('#B868F8');
  });

  it('overviewSeriesStroke: Cube accent; Vector via laneColorKey lift; 通信 mov', () => {
    setLaneColorTheme('dark');
    expect(overviewSeriesStroke('CUBE')).toBe(OVERVIEW_CUBE_STROKE);
    expect(overviewSeriesStroke('VECTOR').toLowerCase()).toBe('#56b19f');
    expect(overviewSeriesStroke('VECTOR')).not.toBe(LANE_COLOR_HEX.vector);
    expect(overviewSeriesStroke('FIXPIPE').toLowerCase()).toBe(
      overviewStrokeHex(LANE_COLOR_HEX.fixp).toLowerCase(),
    );
    expect(overviewSeriesStroke('通信')).toBe('#B868F8');
    // Expected product stroke ~#53B3A3 sits within a few RGB of L+0.2 lift.
    const [r, g, b] = [0x56, 0xb1, 0x9f];
    expect(Math.hypot(r - 0x53, g - 0xb3, b - 0xa3)).toBeLessThan(8);
  });

  it('overviewSeriesStroke light: Cube accent; Vector deepens pastel; 通信 mov', () => {
    setLaneColorTheme('light');
    expect(overviewSeriesStroke('CUBE')).toBe(OVERVIEW_CUBE_STROKE);
    expect(overviewSeriesStroke('VECTOR')).not.toBe(LANE_COLOR_HEX_LIGHT.vector);
    expect(L(overviewSeriesStroke('VECTOR'))).toBeLessThan(L(LANE_COLOR_HEX_LIGHT.vector));
    expect(overviewSeriesStroke('通信')).toBe('#B868F8');
  });
});

describe('ICache miss accent (#291)', () => {
  it('recognises ICACHE_MISS names only, case-insensitively', () => {
    expect(isIcacheMissEvent('ICACHE_MISS')).toBe(true);
    expect(isIcacheMissEvent('icache_miss')).toBe(true);
    expect(isIcacheMissEvent('ICACHE_HIT')).toBe(false);
    expect(isIcacheMissEvent('ICACHE_READ')).toBe(false);
    expect(isIcacheMissEvent('RV_SMOV')).toBe(false);
  });

  it('is a saturated red distinct from the ICACHE_READ lane blue', () => {
    expect(ICACHE_MISS_COLOR.toLowerCase()).toBe('#e7434a');
    expect(ICACHE_MISS_COLOR).not.toBe(LANE_COLOR_HEX['icache-read']);
    const r = parseInt(ICACHE_MISS_COLOR.slice(1, 3), 16);
    const g = parseInt(ICACHE_MISS_COLOR.slice(3, 5), 16);
    const b = parseInt(ICACHE_MISS_COLOR.slice(5, 7), 16);
    expect(r).toBeGreaterThan(g * 2);
    expect(r).toBeGreaterThan(b * 2);
    expect(C(ICACHE_MISS_COLOR)).toBeGreaterThan(0.15);
  });
});
