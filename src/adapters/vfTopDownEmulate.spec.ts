import { describe, expect, it } from 'vitest';
import { vfTopDownFromEmulateTexts } from './vfTopDownEmulate';

const TYPES = `SynthId,SynthName,SynthParentId,SynthLevel,SynthScope
1,retired,,1,1
2,rvecex,1,2,1
7,frontend_bound,,1,1
25,backend_vec_bound,,1,1
28,phy_vreg_stall,25,2,1
21,backend_asu_bound,,1,1
`;

const VALUES = `CoreId,CoreTypeId,SynthId,SynthValue
0,2,1,0.343
0,2,2,0.166
0,2,7,0.128
0,2,25,0.53
0,2,28,0.392
0,2,21,0
0,3,1,0.4
0,3,7,0.28
0,3,25,0.32
0,3,21,0
0,3,28,0.18
`;

const VIEW = `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,1,retired,,,1,0.343
0,2,7,frontend_bound,,,1,0.128
0,2,25,backend_vec_bound,,,1,0.53
0,2,21,backend_asu_bound,,,1,0
0,2,28,phy_vreg_stall,25,backend_vec_bound,2,0.392
`;

const CORE_TYPES = `CoreTypeId,CoreTypeName
1,AIC
2,AIV0
3,AIV1
`;

describe('vfTopDownFromEmulateTexts', () => {
  it('builds Vector sides from the denormalized view CSV', () => {
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: VIEW,
      coreTypes: CORE_TYPES,
    });
    expect(model?.sides.map((s) => s.side)).toEqual(['aiv0']);
    const aiv0 = model!.sides[0];
    expect(aiv0.l1.map((s) => s.id)).toEqual([
      'retired',
      'frontend_bound',
      'backend_vec_bound',
      'backend_asu_bound',
    ]);
    expect(aiv0.dominantBound?.label).toBe('backend_vec_bound');
    expect(aiv0.dominantBound?.ratio).toBeCloseTo(0.53);
    expect(aiv0.dominantResource?.label).toBe('phy_vreg_stall');
  });

  it('joins Types + Values when the view is absent', () => {
    const model = vfTopDownFromEmulateTexts({
      types: TYPES,
      valuesPerSubcore: VALUES,
      coreTypes: CORE_TYPES,
    });
    expect(model?.sides.map((s) => s.side)).toEqual(['aiv0', 'aiv1']);
    expect(model!.sides[1].dominantBound?.ratio).toBeCloseTo(0.32);
  });

  it('normalizes percent-scale SynthValue', () => {
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: VIEW.replace('0.343', '34.3')
        .replace('0.128', '12.8')
        .replace('0.53', '53.0')
        .replace('0.392', '39.2'),
      coreTypes: CORE_TYPES,
    });
    expect(model!.sides[0].l1.find((s) => s.id === 'retired')?.ratio).toBeCloseTo(
      0.343,
    );
  });

  it('omits when no Vector L1 roots', () => {
    expect(
      vfTopDownFromEmulateTexts({
        viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,1,1,retired,,,1,0.5
`,
        coreTypes: CORE_TYPES,
      }),
    ).toBeUndefined();
    expect(vfTopDownFromEmulateTexts({})).toBeUndefined();
  });

  it('falls back to Types+Values when the view has no data rows', () => {
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue\n`,
      types: TYPES,
      valuesPerSubcore: VALUES,
      coreTypes: CORE_TYPES,
    });
    expect(model?.sides.map((s) => s.side)).toEqual(['aiv0', 'aiv1']);
  });

  it('aggregates duplicate SynthId across CoreId on one side', () => {
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,1,retired,,,1,0.2
1,2,1,retired,,,1,0.4
0,2,7,frontend_bound,,,1,0.3
1,2,7,frontend_bound,,,1,0.5
0,2,25,backend_vec_bound,,,1,0.5
1,2,25,backend_vec_bound,,,1,0.1
`,
      coreTypes: CORE_TYPES,
    });
    const aiv0 = model!.sides[0];
    expect(aiv0.nodes.filter((n) => n.id === '1')).toHaveLength(1);
    expect(aiv0.l1.find((s) => s.id === 'retired')?.ratio).toBeCloseTo(0.3);
    // Averaged frontend 0.4 > backend_vec 0.3 → frontend wins dominant.
    expect(aiv0.dominantBound?.id).toBe('7');
  });

  it('clamps ratios into 0..1', () => {
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,1,retired,,,1,1.2
0,2,7,frontend_bound,,,1,-0.1
0,2,25,backend_vec_bound,,,1,0.5
`,
      coreTypes: CORE_TYPES,
    });
    const ratios = model!.sides[0].l1.map((s) => s.ratio);
    expect(ratios.every((r) => r >= 0 && r <= 1)).toBe(true);
    expect(model!.sides[0].l1.find((s) => s.id === 'retired')?.ratio).toBe(1);
    expect(model!.sides[0].l1.find((s) => s.id === 'frontend_bound')?.ratio).toBe(0);
  });

  it('does not rescale the side for a single out-of-contract cell', () => {
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,1,retired,,,1,0.5
0,2,7,frontend_bound,,,1,0.3
0,2,25,backend_vec_bound,,,1,2.0
`,
      coreTypes: CORE_TYPES,
    });
    const l1 = model!.sides[0].l1;
    expect(l1.find((s) => s.id === 'retired')?.ratio).toBeCloseTo(0.5);
    expect(l1.find((s) => s.id === 'frontend_bound')?.ratio).toBeCloseTo(0.3);
    expect(l1.find((s) => s.id === 'backend_vec_bound')?.ratio).toBe(1);
  });

  it('decides percent scale from L1 roots only', () => {
    // Percent L1 + many fraction children would lose a whole-side majority vote.
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,1,retired,,,1,34.3
0,2,7,frontend_bound,,,1,12.8
0,2,25,backend_vec_bound,,,1,53.0
0,2,21,backend_asu_bound,,,1,0
0,2,28,phy_vreg_stall,25,backend_vec_bound,2,0.4
0,2,29,a,25,backend_vec_bound,2,0.3
0,2,30,b,25,backend_vec_bound,2,0.2
0,2,31,c,25,backend_vec_bound,2,0.1
0,2,32,d,25,backend_vec_bound,2,0.05
0,2,33,e,25,backend_vec_bound,2,0.01
`,
      coreTypes: CORE_TYPES,
    });
    expect(model!.sides[0].dominantBound?.label).toBe('backend_vec_bound');
    expect(model!.sides[0].dominantBound?.ratio).toBeCloseTo(0.53);
  });

  it('breaks a two-node parent cycle on the back-edge', () => {
    let model: ReturnType<typeof vfTopDownFromEmulateTexts>;
    expect(() => {
      model = vfTopDownFromEmulateTexts({
        viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,28,backend_vec_bound,29,hot_stall,1,0.5
0,2,29,hot_stall,28,backend_vec_bound,2,0.6
0,2,7,frontend_bound,,,1,0.2
`,
        coreTypes: CORE_TYPES,
      });
    }).not.toThrow();
    const nodes = model!.sides[0].nodes;
    const roots = nodes.filter((n) => n.parentId == null);
    // Back-edge cut promotes 29; 28 stays under it. frontend_bound stays a root.
    expect(roots.map((n) => n.id)).toEqual(['29', '7']);
    expect(nodes.find((n) => n.id === '28')?.parentId).toBe('29');
    expect(model!.sides[0].dominantBound?.id).toBe('28');
  });

  it('pins the 1.5 percent-scale threshold on each side', () => {
    const above = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,1,retired,,,1,2.0
0,2,7,frontend_bound,,,1,0.4
`,
      coreTypes: CORE_TYPES,
    });
    // Non-zero pool [2.0, 0.4] → half are > 1.5 → percent.
    expect(above!.sides[0].l1.find((s) => s.id === 'retired')?.ratio).toBeCloseTo(0.02);
    expect(above!.sides[0].l1.find((s) => s.id === 'frontend_bound')?.ratio).toBeCloseTo(
      0.004,
    );

    const at = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,1,retired,,,1,1.5
0,2,7,frontend_bound,,,1,0.4
`,
      coreTypes: CORE_TYPES,
    });
    // 1.5 is not > 1.5 → fraction path; clamp 1.5 → 1.
    expect(at!.sides[0].l1.find((s) => s.id === 'retired')?.ratio).toBe(1);
    expect(at!.sides[0].l1.find((s) => s.id === 'frontend_bound')?.ratio).toBeCloseTo(0.4);
  });

  it('treats a 2-of-4 percent L1 split as percent scale', () => {
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,1,retired,,,1,45
0,2,7,frontend_bound,,,1,55
0,2,25,backend_vec_bound,,,1,0.3
0,2,21,backend_asu_bound,,,1,0.2
`,
      coreTypes: CORE_TYPES,
    });
    expect(model!.sides[0].l1.find((s) => s.id === 'retired')?.ratio).toBeCloseTo(0.45);
    expect(model!.sides[0].dominantBound?.label).toBe('frontend_bound');
    expect(model!.sides[0].dominantBound?.ratio).toBeCloseTo(0.55);
  });

  it('treats a lone non-zero percent L1 root as percent scale', () => {
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,1,retired,,,1,34.3
0,2,7,frontend_bound,,,1,0
0,2,25,backend_vec_bound,,,1,0
0,2,21,backend_asu_bound,,,1,0
`,
      coreTypes: CORE_TYPES,
    });
    expect(model!.sides[0].l1.find((s) => s.id === 'retired')?.ratio).toBeCloseTo(0.343);
  });

  it('skips zero-ratio bounds for dominantBound', () => {
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,1,retired,,,1,0.5
0,2,7,frontend_bound,,,1,0
0,2,25,backend_vec_bound,,,1,0
`,
      coreTypes: CORE_TYPES,
    });
    expect(model!.sides[0].dominantBound).toBeUndefined();
  });

  it('clears dangling parentId so the node stays reachable as a root', () => {
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,25,backend_vec_bound,,,1,0.5
0,2,28,phy_vreg_stall,999,missing,2,0.4
0,2,7,frontend_bound,,,1,0.2
`,
      coreTypes: CORE_TYPES,
    });
    const orphan = model!.sides[0].nodes.find((n) => n.id === '28');
    expect(orphan?.parentId).toBeNull();
  });

  it('includes dangling-parent L1 rows in the percent-scale vote', () => {
    // Three fraction-looking L1 values + one percent L1 that starts with a
    // missing parent — without pre-clearing, the vote misses the last root.
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,1,retired,,,1,2
0,2,7,frontend_bound,,,1,1
0,2,25,backend_vec_bound,,,1,1
0,2,21,backend_asu_bound,999,missing,1,2
`,
      coreTypes: CORE_TYPES,
    });
    expect(model!.sides[0].l1.find((s) => s.id === 'retired')?.ratio).toBeCloseTo(0.02);
    expect(model!.sides[0].l1.find((s) => s.id === 'backend_asu_bound')?.ratio).toBeCloseTo(
      0.02,
    );
  });

  it('derives dominantBound from the same L1 map as the bar (last-wins)', () => {
    const model = vfTopDownFromEmulateTexts({
      viewPerSubcore: `CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue
0,2,7,frontend_bound,,,1,0.7
0,2,70,frontend_bound,,,1,0.4
0,2,25,backend_vec_bound,,,1,0.3
`,
      coreTypes: CORE_TYPES,
    });
    const aiv0 = model!.sides[0];
    expect(aiv0.l1.find((s) => s.id === 'frontend_bound')?.ratio).toBeCloseTo(0.4);
    expect(aiv0.dominantBound?.id).toBe('70');
    expect(aiv0.dominantBound?.ratio).toBeCloseTo(0.4);
  });
});
