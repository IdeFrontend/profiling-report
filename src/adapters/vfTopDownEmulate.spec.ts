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
});
