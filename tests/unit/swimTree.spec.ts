import { describe, expect, it } from 'vitest';
import {
  collectLeafEventsFromModel,
  countLeafThreads,
  filterCollapsedTree,
  findEventInModel,
  isComputeCategory,
  isFolderNode,
  nestCardTreeFromFlatCorePipes,
  nestEmulateHardwareTree,
  unionEventIntervals,
  walkVisibleRows,
  withoutExperimentalLanes,
} from '../../src/domain/swimTree';
import { MEMORY_UTIL_BYTES_COLOR } from '../../src/domain/laneColors';
import type { SwimlaneModel, SwimThread } from '../../src/domain/types';
import {
  contentHeightFromModel,
  COUNTER_LANE_HEIGHT,
  counterFolderPaintsOverlay,
  flatLaneHeight,
  IDLE_COLLAPSE,
  LANE_GROUP_HEADER_HEIGHT,
  LANE_HEIGHT,
  laneChromeHeight,
  layoutHeaders,
  rebuildLayout,
  type CollapseTransform,
} from '../../src/swimlane/layout';

function nestedModel(): SwimlaneModel {
  return {
    minTime: 0,
    maxTime: 1000,
    processes: [
      {
        id: 'card0',
        name: 'Card0',
        threads: [
          { id: 'comm', name: '通信', events: [], utilization: 1 },
          {
            id: 'compute',
            name: '计算',
            events: [],
            utilization: 1,
            children: [
              {
                id: 'cube',
                name: 'Core0.Cube',
                events: [],
                utilization: 0.8,
                children: [
                  {
                    id: 'mte1',
                    name: 'MTE1',
                    utilization: 0.5,
                    events: [{ id: 'e1', name: 'busy', startTime: 0, duration: 10 }],
                  },
                ],
              },
              {
                id: 'vec0',
                name: 'Core0.Vec0',
                events: [],
                utilization: 0.7,
                children: [
                  {
                    id: 'scalar',
                    name: 'SCALAR',
                    events: [{ id: 'e2', name: 'busy', startTime: 0, duration: 5 }],
                  },
                ],
              },
            ],
          },
          { id: 'hbm', name: '储存HBM', events: [], utilization: 0.4 },
        ],
      },
    ],
  };
}

describe('swimTree + nested layout', () => {
  it('isFolderNode uses children property presence', () => {
    expect(isFolderNode({ id: 'a', name: 'a', events: [], children: [] })).toBe(true);
    expect(isFolderNode({ id: 'b', name: 'b', events: [] })).toBe(false);
  });

  it('isComputeCategory prefers categoryKey over display name', () => {
    expect(isComputeCategory({ id: 'a', name: 'Compute', events: [], categoryKey: 'compute' })).toBe(
      true,
    );
    expect(isComputeCategory({ id: 'b', name: '计算', events: [] })).toBe(true);
    expect(isComputeCategory({ id: 'c', name: '通信', events: [], categoryKey: 'comm' })).toBe(false);
  });

  it('filterCollapsedTree keeps folder row when nested id collapsed', () => {
    const filtered = filterCollapsedTree(nestedModel(), ['cube']);
    const compute = filtered.processes[0]!.threads[1]!;
    const cube = compute.children!.find((c) => c.id === 'cube')!;
    expect(isFolderNode(cube)).toBe(true);
    expect(cube.children).toEqual([]);
    expect(compute.children!.find((c) => c.id === 'vec0')!.children!.length).toBe(1);
  });

  it('walkVisibleRows / rebuildLayout: Card header + folder lanes + leaf events', () => {
    const model = nestedModel();
    const rows = walkVisibleRows(model);
    expect(rows.filter((r) => r.kind === 'header')).toHaveLength(1);
    expect(rows.filter((r) => r.kind === 'folder').map((r) => r.thread.name)).toEqual([
      '计算',
      'Core0.Cube',
      'Core0.Vec0',
    ]);
    expect(rows.filter((r) => r.kind === 'leaf').map((r) => r.thread.name)).toEqual([
      '通信',
      'MTE1',
      'SCALAR',
      '储存HBM',
    ]);

    const layout = rebuildLayout(model);
    expect(layout.headers[0]).toMatchObject({ id: 'card0', name: 'Card0', y: 0 });
    expect(layoutHeaders(model)).toEqual(layout.headers);
    expect(layout.events.map((e) => e.id).sort()).toEqual(['e1', 'e2']);
    expect(layout.lanes.some((l) => l.folder && l.thread.name === '计算')).toBe(true);
    expect(layout.lanes.find((l) => l.thread.id === 'mte1')?.folder).toBeFalsy();

    // 1 header + 3 folders + 4 leaves
    expect(contentHeightFromModel(model)).toBe(
      LANE_GROUP_HEADER_HEIGHT + 7 * LANE_HEIGHT,
    );
  });

  it('skipCardHeaders omits Card header height and layout headers', () => {
    const model = { ...nestedModel(), skipCardHeaders: true as const };
    expect(contentHeightFromModel(model)).toBe(7 * LANE_HEIGHT);
    expect(rebuildLayout(model).headers).toEqual([]);
  });

  it('collectLeafEventsFromModel skips folders and spacers without events', () => {
    const events = collectLeafEventsFromModel(nestedModel());
    expect(events.map((e) => e.id).sort()).toEqual(['e1', 'e2']);
    expect(countLeafThreads(nestedModel().processes[0]!.threads)).toBe(4);
  });

  it('rebuildLayout resolves counter lane color from CTEF process_name + theme', () => {
    const layout = rebuildLayout({
      minTime: 0,
      maxTime: 1000,
      processes: [
        {
          id: 'p-ct',
          name: 'AIV0_UB_UTILIZATION (memory_utilization)',
          threads: [
            {
              id: 'counter-AIV0_UB_UTILIZATION',
              name: 'Using Bytes (KB)',
              events: [],
              counter: {
                points: [
                  {
                    t: 0,
                    v: 0.05,
                    values: { 'Utilization (%)': 2, 'Using Bytes (KB)': 0.05 },
                  },
                ],
                yMax: 0.05,
                colorHex: '#E7434A',
              },
            },
          ],
        },
      ],
    });
    const lane = layout.lanes.find((l) => l.counter);
    expect(lane?.color).toBe(MEMORY_UTIL_BYTES_COLOR);
    expect(lane?.thread.counter?.points[0]?.values?.['Using Bytes (KB)']).toBe(0.05);
  });

  it('rebuildLayout gives CounterTrack lanes COUNTER_LANE_HEIGHT (26), intervals LANE_HEIGHT', () => {
    const layout = rebuildLayout({
      minTime: 0,
      maxTime: 1000,
      skipCardHeaders: true,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 'counter-1',
              name: 'Using Bytes (KB)',
              events: [],
              counter: { points: [{ t: 0, v: 1 }], yMax: 1, colorHex: '#3D64AD' },
            },
            {
              id: 't-interval',
              name: 'SCALAR',
              events: [{ id: 'e1', name: 'op', startTime: 0, duration: 10 }],
            },
          ],
        },
      ],
    });
    const counterLane = layout.lanes.find((l) => l.counter)!;
    const intervalLane = layout.lanes.find((l) => l.thread.id === 't-interval')!;
    expect(counterLane.height).toBe(COUNTER_LANE_HEIGHT);
    expect(flatLaneHeight(counterLane)).toBe(26);
    expect(flatLaneHeight(intervalLane)).toBe(LANE_HEIGHT);

    const folder: SwimThread = {
      id: 'folder',
      name: 'memory_utilization',
      events: [],
      counterSeries: [
        { points: [{ t: 0, v: 1 }], yMax: 1 },
        { points: [{ t: 0, v: 2 }], yMax: 2 },
      ],
      children: [
        { id: 'a', name: 'a', events: [], counter: { points: [{ t: 0, v: 1 }], yMax: 1 } },
        { id: 'b', name: 'b', events: [], counter: { points: [{ t: 0, v: 2 }], yMax: 2 } },
      ],
    };
    const folderLane = { thread: folder, rowCount: 1 };
    const opening: CollapseTransform = {
      active: true,
      folds: [
        {
          groupId: 'folder',
          foldY: LANE_HEIGHT,
          groupTop: 0,
          subtreeEnd: LANE_HEIGHT + COUNTER_LANE_HEIGHT * 2,
          visible: 0.5,
          shift: 20,
        },
      ],
    };
    expect(counterFolderPaintsOverlay(folder, ['folder'], IDLE_COLLAPSE)).toBe(true);
    expect(laneChromeHeight(folderLane, ['folder'], IDLE_COLLAPSE)).toBe(COUNTER_LANE_HEIGHT);
    expect(counterFolderPaintsOverlay(folder, [], IDLE_COLLAPSE)).toBe(false);
    expect(laneChromeHeight(folderLane, [], IDLE_COLLAPSE)).toBe(LANE_HEIGHT);
    expect(counterFolderPaintsOverlay(folder, ['folder'], opening)).toBe(false);
    expect(laneChromeHeight(folderLane, ['folder'], opening)).toBe(
      LANE_HEIGHT + (COUNTER_LANE_HEIGHT - LANE_HEIGHT) * 0.5,
    );
    expect(contentHeightFromModel({
      minTime: 0,
      maxTime: 1000,
      skipCardHeaders: true,
      processes: [
        {
          id: 'p',
          name: 'P',
          threads: [
            {
              id: 'counter-1',
              name: 'Using Bytes (KB)',
              events: [],
              counter: { points: [{ t: 0, v: 1 }], yMax: 1 },
            },
            {
              id: 't-interval',
              name: 'SCALAR',
              events: [{ id: 'e1', name: 'op', startTime: 0, duration: 10 }],
            },
          ],
        },
      ],
    })).toBe(COUNTER_LANE_HEIGHT + LANE_HEIGHT);

    const subcore: SwimThread = {
      id: 'core0-aic',
      name: 'AIC',
      events: [],
      counterOverlayPersistent: true,
      counterSeries: [{ points: [{ t: 0, v: 40 }], yMax: 100, colorHex: '#3f64ae' }],
      children: [{ id: 'pipe', name: 'PIPE', events: [] }],
    };
    expect(counterFolderPaintsOverlay(subcore, [], IDLE_COLLAPSE)).toBe(true);
    expect(rebuildLayout({
      minTime: 0,
      maxTime: 1000,
      skipCardHeaders: true,
      processes: [{ id: 'sim', name: 'Simulator', threads: [subcore] }],
    }).lanes[0]!.height).toBe(COUNTER_LANE_HEIGHT);
  });

  it('rebuildLayout carries no bands; folders still lay out as lanes', () => {
    const layout = rebuildLayout(nestedModel());
    expect('bands' in layout).toBe(false);
    expect(layout.lanes.filter((l) => l.folder).length).toBeGreaterThan(0);
  });

  it('unionEventIntervals merges overlapping and touching intervals into disjoint ranges', () => {
    const ev = (id: string, startTime: number, duration: number) => ({ id, name: id, startTime, duration });

    // Overlapping spans merge; count = number of merged source events.
    expect(unionEventIntervals([ev('a', 0, 10), ev('b', 5, 10)])).toEqual([
      { startTime: 0, duration: 15, count: 2, sources: [ev('a', 0, 10), ev('b', 5, 10)] },
    ]);

    // Touching (end === next.start) merges into one span, still two tasks.
    expect(unionEventIntervals([ev('a', 0, 10), ev('b', 10, 5)])).toEqual([
      { startTime: 0, duration: 15, count: 2, sources: [ev('a', 0, 10), ev('b', 10, 5)] },
    ]);

    // Disjoint stays separate, sorted by start; one task each.
    expect(unionEventIntervals([ev('b', 20, 5), ev('a', 0, 10)])).toEqual([
      { startTime: 0, duration: 10, count: 1, sources: [ev('a', 0, 10)] },
      { startTime: 20, duration: 5, count: 1, sources: [ev('b', 20, 5)] },
    ]);

    expect(unionEventIntervals([])).toEqual([]);
  });

  it('PR-SWIM-014: collapsed folder carries disjoint-union summaryEvents; expanded omits', () => {
    const collapsed = filterCollapsedTree(nestedModel(), ['cube']);
    const compute = collapsed.processes[0]!.threads[1]!;
    const cube = compute.children!.find((c) => c.id === 'cube')!;
    expect(cube.summaryEvents).toEqual([
      {
        id: 'cube/summary/0',
        name: 'busy',
        startTime: 0,
        duration: 10,
        taskCount: 1,
        laneName: 'MTE1',
        sourceEvent: { id: 'e1', name: 'busy', startTime: 0, duration: 10 },
      },
    ]);
    // Expanded folder has no summary.
    const vec0 = compute.children!.find((c) => c.id === 'vec0')!;
    expect(vec0.summaryEvents).toBeUndefined();

    // Collapse the whole 计算 subtree: e1 (0..10) ∪ e2 (0..5) = 0..10, 2 tasks.
    const computeCollapsed = filterCollapsedTree(nestedModel(), ['compute']);
    const c2 = computeCollapsed.processes[0]!.threads[1]!;
    expect(c2.summaryEvents).toEqual([
      {
        id: 'compute/summary/0',
        name: '',
        startTime: 0,
        duration: 10,
        taskCount: 2,
        sourceEvents: [
          { id: 'e1', name: 'busy', startTime: 0, duration: 10 },
          { id: 'e2', name: 'busy', startTime: 0, duration: 5 },
        ],
      },
    ]);
  });

  it('PR-SWIM-016: findEventInModel indexes leaves and summaryEvents once per model', async () => {
    const model = nestedModel();
    const leaf = findEventInModel(model, 'e1');
    expect(leaf?.id).toBe('e1');
    expect(findEventInModel(model, 'e1')).toBe(leaf);
    expect(findEventInModel(model, 'missing')).toBeNull();

    const collapsed = filterCollapsedTree(model, ['cube']);
    expect(findEventInModel(collapsed, 'cube/summary/0')?.taskCount).toBe(1);
    expect(findEventInModel(collapsed, 'e1')).toBeNull();

    const src = (await import('../../src/domain/swimTree.ts?raw')).default as string;
    expect(src).toMatch(/eventIndexByModel/);
    expect(src).toMatch(/eventIndexFor\(model\)\.get\(id\)/);
  });

  it('nestCardTreeFromFlatCorePipes builds Onboard → Card → Core → Unit → pipe', () => {
    const flat: SwimlaneModel = {
      minTime: 0,
      maxTime: 100,
      metadata: { nestCardTree: true },
      processes: [
        {
          id: '1',
          // Catalog embeds often stamp process_name as the file kind (PipeTrace).
          name: 'PipeTrace',
          threads: [
            {
              id: 't-1-1',
              name: 'Core0.Cube/SCALAR',
              utilization: 0.8,
              events: [{ id: 'e1', name: 'op', startTime: 0, duration: 10 }],
            },
            {
              id: 't-1-2',
              name: 'Core0.Cube/MTE1',
              utilization: 0.4,
              events: [{ id: 'e2', name: 'op', startTime: 0, duration: 5 }],
            },
            {
              id: 't-1-3',
              name: 'Core0.Vec0/MTE3',
              events: [{ id: 'e3', name: 'op', startTime: 0, duration: 5 }],
            },
            {
              id: 't-1-4',
              name: 'Core1.Cube/CUBE',
              events: [{ id: 'e4', name: 'op', startTime: 0, duration: 5 }],
            },
          ],
        },
      ],
    };
    const nested = nestCardTreeFromFlatCorePipes(flat);
    expect(nested.processes).toHaveLength(1);
    expect(nested.processes[0]!.name).toBe('Onboard');
    // UI-71: Card folder is Card0…N, not the CTEF process_name.
    expect(nested.processes[0]!.threads.map((t) => t.name)).toEqual(['Card0']);
    const card = nested.processes[0]!.threads[0]!;
    expect(card.children!.map((c) => c.name)).toEqual(['Core0', 'Core1']);
    const core0 = card.children!.find((c) => c.name === 'Core0')!;
    expect(core0.children!.map((c) => c.name)).toEqual(['Cube', 'Vec0']);
    const cube = core0.children!.find((c) => c.name === 'Cube')!;
    expect(cube.children!.map((c) => c.name).sort()).toEqual(['MTE1', 'SCALAR']);
    expect(cube.children!.map((c) => c.id).sort()).toEqual(['t-1-1', 't-1-2']);
    expect(collectLeafEventsFromModel(nested).map((e) => e.id).sort()).toEqual([
      'e1',
      'e2',
      'e3',
      'e4',
    ]);
    expect(nested.metadata?.defaultCollapsedIds).toEqual(['1/Core1']);
  });

  it('nestEmulateHardwareTree builds Simulator → Card → Core → Unit → Pipe → Slot', () => {
    const flat: SwimlaneModel = {
      minTime: 0,
      maxTime: 100,
      processes: [
        {
          id: 'p-1',
          name: 'AIV0_SCALAR (scalar_instr)',
          threads: [
            {
              id: 't-1-0',
              name: 'SCALAR_SLOT00',
              events: [{ id: 'e1', name: 'op', startTime: 0, duration: 10 }],
            },
            {
              id: 't-1-1',
              name: 'SCALAR_SLOT01',
              events: [{ id: 'e2', name: 'op', startTime: 0, duration: 5 }],
            },
          ],
        },
        {
          id: 'p-20',
          name: 'AIV0_SCALAR (scalar_instr)',
          threads: [
            {
              id: 't-20-0',
              name: 'SCALAR_SLOT00',
              events: [{ id: 'e3', name: 'op', startTime: 0, duration: 4 }],
            },
          ],
        },
        {
          id: 'p-counter-44',
          name: 'AIV0_UB_UTILIZATION (memory_utilization)',
          threads: [
            {
              id: 'counter-44-memory_utilization',
              name: 'memory_utilization',
              events: [],
              counterSeries: [
                { points: [{ t: 0, v: 1 }], yMax: 1 },
                { points: [{ t: 0, v: 2 }], yMax: 2 },
              ],
              children: [
                {
                  id: 'counter-44-memory_utilization-Utilization (%)',
                  name: 'Utilization (%)',
                  events: [],
                  counter: { points: [{ t: 0, v: 1 }], yMax: 1 },
                },
                {
                  id: 'counter-44-memory_utilization-Using Bytes (KB)',
                  name: 'Using Bytes (KB)',
                  events: [],
                  counter: { points: [{ t: 0, v: 2 }], yMax: 2 },
                },
              ],
            },
          ],
        },
        {
          id: 'p-aicore-utilization',
          name: 'AICore utilization',
          threads: [
            {
              id: 'aicore-aic',
              name: 'AIC',
              events: [],
              counter: { points: [{ t: 0, v: 50 }], yMax: 100 },
            },
          ],
        },
      ],
    };
    const nested = nestEmulateHardwareTree(flat, {
      cardName: 'rms_norm_quant',
      coreByPid: new Map([
        ['1', 0],
        ['20', 7],
        ['44', 7],
      ]),
    });
    expect(nested.processes).toHaveLength(1);
    expect(nested.processes[0]!.name).toBe('Simulator');
    expect(nested.processes[0]!.threads.map((t) => t.name)).toEqual([
      'rms_norm_quant',
      'AICore utilization',
    ]);
    // cardName is caller-supplied; adaptEmulate always passes Card0 (UI-71).
    const card = nested.processes[0]!.threads[0]!;
    expect(card.name).toBe('rms_norm_quant');
    expect(card.children!.map((c) => c.name)).toEqual(['Core0', 'Core7']);
    const scalar = card.children![0]!.children![0]!.children![0]!;
    expect(scalar.name).toBe('SCALAR');
    expect(scalar.children!.map((s) => s.name)).toEqual(['SCALAR_SLOT00', 'SCALAR_SLOT01']);
    expect(scalar.children!.map((s) => s.id)).toEqual(['t-1-0', 't-1-1']);
    const core7 = card.children!.find((c) => c.name === 'Core7')!;
    const aiv = core7.children!.find((u) => u.name === 'AIV0')!;
    const ub = aiv.children!.find((p) => p.name === 'UB')!;
    expect(ub.counterSeries).toHaveLength(2);
    expect(ub.children!.map((c) => c.name)).toEqual(['Utilization (%)', 'Using Bytes (KB)']);
    expect(ub.children!.some((c) => c.name === 'memory_utilization')).toBe(false);
    expect(nested.metadata?.defaultCollapsedIds).toEqual(
      expect.arrayContaining(['card-emulate/Core7', ub.id]),
    );
    expect(nested.metadata?.defaultCollapsedIds).not.toContain('counter-44-memory_utilization');
    expect(nested.metadata?.defaultCollapsedIds ?? []).not.toContain('card-emulate/Core0');
    expect(nested.metadata?.defaultCollapsedIds ?? []).not.toContain('card-emulate/Core0/AIV0');
    expect(collectLeafEventsFromModel(nested).map((e) => e.id).sort()).toEqual(['e1', 'e2', 'e3']);
  });

  it('nestEmulateHardwareTree puts unit_utilization under Unit → UNIT_UTILIZATION pipe', () => {
    const flat: SwimlaneModel = {
      minTime: 0,
      maxTime: 10,
      processes: [
        {
          id: 'p-counter-10',
          name: 'AIV0_UNIT_UTILIZATION (unit_utilization)',
          threads: [
            {
              id: 'counter-10-unit_utilization',
              name: 'unit_utilization',
              events: [],
              counter: { points: [{ t: 0, v: 40 }], yMax: 80 },
            },
          ],
        },
      ],
    };
    const nested = nestEmulateHardwareTree(flat, { cardName: 'Card0' });
    const card = nested.processes[0]!.threads[0]!;
    const aiv = card.children![0]!.children!.find((u) => u.name === 'AIV0')!;
    expect(aiv.children!.map((p) => p.name)).toEqual(['UNIT_UTILIZATION']);
    const pipe = aiv.children![0]!;
    expect(isFolderNode(pipe)).toBe(true);
    expect(pipe.children!.map((c) => c.id)).toEqual(['counter-10-unit_utilization']);
  });

  it('nestEmulateHardwareTree puts CoreN.Unit/PIPE loose lanes under the matched core', () => {
    const flat: SwimlaneModel = {
      minTime: 0,
      maxTime: 10,
      processes: [
        {
          id: 'p-core7',
          name: 'pack',
          threads: [
            {
              id: 't-scalar',
              name: 'Core7.Cube/SCALAR',
              events: [{ id: 'e1', name: 'op', startTime: 0, duration: 1 }],
            },
            {
              id: 't-loose',
              name: 'orphan',
              events: [{ id: 'e2', name: 'op', startTime: 0, duration: 1 }],
            },
          ],
        },
      ],
    };
    const nested = nestEmulateHardwareTree(flat, { cardName: 'Card0' });
    const card = nested.processes[0]!.threads[0]!;
    expect(card.children!.map((c) => c.name)).toEqual(['Core7']);
    const other = card.children![0]!.children!.find((u) => u.name === 'Other')!;
    expect(other.children!.map((c) => c.id)).toEqual(['t-loose']);
  });

  it('nestEmulateHardwareTree nests SIMT warps and BUBBLES under the stamped core', () => {
    const flat: SwimlaneModel = {
      minTime: 0,
      maxTime: 20,
      processes: [
        {
          id: 'p-1',
          name: 'AIV0_SCALAR (scalar_instr)',
          threads: [
            {
              id: 't-1-0',
              name: 'SCALAR_SLOT00',
              events: [{ id: 'e1', name: 'op', startTime: 0, duration: 2 }],
            },
          ],
        },
        {
          id: 'p-2',
          name: 'AIV0_SIMT_INSTR_WARP00',
          threads: [
            {
              id: 't-2-0',
              name: 'WARP00_SLOT00',
              events: [{ id: 'e2', name: 'SIMT_S2R', startTime: 1, duration: 1 }],
            },
            {
              id: 't-2-1',
              name: 'WARP00_SLOT01',
              events: [{ id: 'e3', name: 'SIMT_S2R', startTime: 2, duration: 1 }],
            },
          ],
        },
        {
          id: 'p-3',
          name: 'AIV1_SIMT_INSTR_WARP01',
          threads: [
            {
              id: 't-3-0',
              name: 'WARP01_SLOT00',
              events: [{ id: 'e4', name: 'SIMT_S2R', startTime: 3, duration: 1 }],
            },
          ],
        },
        {
          id: 'p-4',
          name: 'AIC_BUBBLES',
          threads: [
            {
              id: 't-4-0',
              name: 'AIC_BUBBLES',
              events: [{ id: 'e5', name: 'BUBBLE', startTime: 0, duration: 4 }],
            },
          ],
        },
        {
          id: 'p-12',
          name: 'AIV0_SIMT_INSTR_WARP00',
          threads: [
            {
              id: 't-12-0',
              name: 'WARP00_SLOT00',
              events: [{ id: 'e6', name: 'SIMT_S2R', startTime: 4, duration: 1 }],
            },
          ],
        },
        {
          id: 'p-14',
          name: 'AIC_BUBBLES',
          threads: [
            {
              id: 't-14-0',
              name: 'AIC_BUBBLES',
              events: [{ id: 'e7', name: 'BUBBLE', startTime: 5, duration: 3 }],
            },
          ],
        },
      ],
    };
    const nested = nestEmulateHardwareTree(flat, {
      cardName: 'Card0',
      coreByPid: new Map([
        ['1', 0],
        ['2', 0],
        ['3', 0],
        ['4', 0],
        ['12', 16],
        ['14', 16],
      ]),
    });
    const card = nested.processes[0]!.threads[0]!;
    expect(nested.processes[0]!.threads.map((t) => t.name)).toEqual(['Card0']);
    expect(card.children!.map((c) => c.name)).toEqual(['Core0', 'Core16']);
    const core0 = card.children![0]!;
    const aiv0 = core0.children!.find((u) => u.name === 'AIV0')!;
    const simt = aiv0.children!.find((p) => p.name === 'SIMT')!;
    expect(simt.children!.map((w) => w.name)).toEqual(['WARP00']);
    expect(simt.children![0]!.children!.map((s) => ({ id: s.id, name: s.name }))).toEqual([
      { id: 't-2-0', name: 'WARP00_SLOT00' },
      { id: 't-2-1', name: 'WARP00_SLOT01' },
    ]);
    const aiv1 = core0.children!.find((u) => u.name === 'AIV1')!;
    const warp1 = aiv1.children!.find((p) => p.name === 'SIMT')!.children![0]!;
    expect(warp1.name).toBe('WARP01');
    expect(warp1.children!.map((s) => s.name)).toEqual(['WARP01_SLOT00']);
    const aic = core0.children!.find((u) => u.name === 'AIC')!;
    const bubbles = aic.children!.find((p) => p.name === 'BUBBLES')!;
    expect(isFolderNode(bubbles)).toBe(false);
    expect(bubbles.id).toBe('t-4-0');
    const core16 = card.children!.find((c) => c.name === 'Core16')!;
    const simt16 = core16.children!.find((u) => u.name === 'AIV0')!.children!.find((p) => p.name === 'SIMT')!;
    expect(simt16.children![0]!.children!.map((s) => s.id)).toEqual(['t-12-0']);
    const bubble16 = core16.children!.find((u) => u.name === 'AIC')!.children!.find((p) => p.name === 'BUBBLES')!;
    expect(bubble16.id).toBe('t-14-0');
    expect(collectLeafEventsFromModel(nested).map((e) => e.id).sort()).toEqual([
      'e1',
      'e2',
      'e3',
      'e4',
      'e5',
      'e6',
      'e7',
    ]);
  });

  it('PR-SWIM-019: withoutExperimentalLanes drops BUBBLES, SIMT, SIMD, FC, PUSHQ_DISPATCH, and PUSHQ_SLOT rows', () => {
    const model: SwimlaneModel = {
      minTime: 0,
      maxTime: 10,
      processes: [
        {
          id: 'p-0',
          name: 'Simulator',
          threads: [
            {
              id: 'unit',
              name: 'AIV0',
              events: [],
              children: [
                {
                  id: 'scalar',
                  name: 'SCALAR',
                  events: [{ id: 's', name: 'op', startTime: 0, duration: 1 }],
                },
                {
                  id: 'bubbles',
                  name: 'BUBBLES',
                  events: [{ id: 'b', name: 'BUBBLE', startTime: 0, duration: 1 }],
                },
                {
                  id: 'simt',
                  name: 'SIMT',
                  events: [],
                  children: [
                    {
                      id: 'warp',
                      name: 'WARP00',
                      events: [{ id: 'w', name: 'SIMT_S2R', startTime: 0, duration: 1 }],
                    },
                  ],
                },
                {
                  id: 'simd',
                  name: 'SIMD',
                  events: [{ id: 'd', name: 'op', startTime: 0, duration: 1 }],
                },
                {
                  id: 'fc',
                  name: 'FC',
                  events: [],
                  children: [
                    {
                      id: 'fc-slot',
                      name: 'FC_SLOT00',
                      events: [{ id: 'f', name: 'JUMP', startTime: 0, duration: 1 }],
                    },
                  ],
                },
                {
                  id: 'pushq',
                  name: 'PUSHQ',
                  events: [],
                  children: [
                    {
                      id: 'pushq-slot',
                      name: 'PUSHQ_SLOT00',
                      events: [{ id: 'q', name: 'op', startTime: 0, duration: 1 }],
                    },
                    {
                      id: 'pushq-issue',
                      name: 'issue_queue_utilization',
                      events: [],
                    },
                  ],
                },
                {
                  id: 'pushq-dispatch',
                  name: 'PUSHQ_DISPATCH',
                  events: [{ id: 'd2', name: 'op', startTime: 0, duration: 1 }],
                },
              ],
            },
          ],
        },
      ],
    };
    const hidden = withoutExperimentalLanes(model);
    const unit = hidden.processes[0]!.threads[0]!;
    expect(unit.children!.map((c) => c.name)).toEqual(['SCALAR', 'PUSHQ']);
    expect(unit.children!.find((c) => c.name === 'PUSHQ')!.children!.map((c) => c.name)).toEqual([
      'issue_queue_utilization',
    ]);
    expect(model.processes[0]!.threads[0]!.children!.map((c) => c.name)).toEqual([
      'SCALAR',
      'BUBBLES',
      'SIMT',
      'SIMD',
      'FC',
      'PUSHQ',
      'PUSHQ_DISPATCH',
    ]);
  });

  it('nestEmulateHardwareTree keeps a sole non-Core0 core folder expanded', () => {
    const flat: SwimlaneModel = {
      minTime: 0,
      maxTime: 10,
      processes: [
        {
          id: 'p-1',
          name: 'AIV0_SCALAR (scalar_instr)',
          threads: [
            {
              id: 't-1-0',
              name: 'SCALAR_SLOT00',
              events: [{ id: 'e1', name: 'op', startTime: 0, duration: 1 }],
            },
          ],
        },
      ],
    };
    const nested = nestEmulateHardwareTree(flat, {
      cardName: 'Card0',
      coreByPid: new Map([['1', 7]]),
    });
    const card = nested.processes[0]!.threads[0]!;
    expect(card.children!.map((c) => c.name)).toEqual(['Core7']);
    expect(nested.metadata?.defaultCollapsedIds).toBeUndefined();
  });

  it('nestCardTreeFromFlatCorePipes folds groupN.veccoreM pids into Card → Core → Vec → pipe', () => {
    const flat: SwimlaneModel = {
      minTime: 0,
      maxTime: 10,
      processes: [
        {
          id: 'p-group0.veccore0',
          name: 'Process group0.veccore0',
          threads: [
            {
              id: 't-g0-0-s',
              name: 'tid-SCALAR',
              events: [{ id: 'e1', name: 'SCALAR', startTime: 0, duration: 1 }],
            },
            {
              id: 't-g0-0-v',
              name: 'tid-VECTOR',
              utilization: 0.99,
              events: [{ id: 'e2', name: 'VECTOR', startTime: 0, duration: 8 }],
            },
          ],
        },
        {
          id: 'p-group0.veccore1',
          name: 'Process group0.veccore1',
          threads: [
            {
              id: 't-g0-1-v',
              name: 'VECTOR',
              events: [{ id: 'e3', name: 'VECTOR', startTime: 0, duration: 7 }],
            },
          ],
        },
        {
          id: 'p-group4.veccore0',
          name: 'Process group4.veccore0',
          threads: [
            {
              id: 't-g4-0-v',
              name: 'tid-VECTOR',
              events: [{ id: 'e4', name: 'VECTOR', startTime: 0, duration: 6 }],
            },
          ],
        },
      ],
    };
    const nested = nestCardTreeFromFlatCorePipes(flat);
    expect(nested.processes).toHaveLength(1);
    expect(nested.processes[0]!.name).toBe('Onboard');
    expect(nested.processes[0]!.threads.map((t) => t.name)).toEqual(['Card0']);
    const card0 = nested.processes[0]!.threads[0]!;
    expect(card0.children!.map((c) => c.name)).toEqual(['Core0_0', 'Core0_1', 'Core4_0']);
    const core0 = card0.children!.find((c) => c.name === 'Core0_0')!;
    expect(core0.children!.map((c) => c.name)).toEqual(['Vec']);
    const vec = core0.children![0]!;
    expect(vec.children!.map((p) => p.name).sort()).toEqual(['SCALAR', 'VECTOR']);
    expect(vec.children!.map((p) => p.id).sort()).toEqual(['t-g0-0-s', 't-g0-0-v']);
    expect(collectLeafEventsFromModel(nested).map((e) => e.id).sort()).toEqual([
      'e1',
      'e2',
      'e3',
      'e4',
    ]);
    const collapsed = nested.metadata?.defaultCollapsedIds ?? [];
    expect(collapsed).not.toContain(card0.children!.find((c) => c.name === 'Core0_0')!.id);
    expect(collapsed).toContain(card0.children!.find((c) => c.name === 'Core0_1')!.id);
    expect(collapsed).toContain(card0.children!.find((c) => c.name === 'Core4_0')!.id);
  });

  it('nestCardTreeFromFlatCorePipes mixed group pids keep unused CardN for CoreN.Unit/PIPE', () => {
    const leaf = (id: string, name: string): SwimThread => ({
      id,
      name,
      events: [{ id: `e-${id}`, name: 'op', startTime: 0, duration: 1 }],
    });
    const flat: SwimlaneModel = {
      minTime: 0,
      maxTime: 10,
      metadata: { nestCardTree: true },
      processes: [
        {
          id: 'p-group1.veccore0',
          name: 'Process group1.veccore0',
          threads: [leaf('t-g1', 'VECTOR')],
        },
        {
          id: 'p-group2.veccore0',
          name: 'Process group2.veccore0',
          threads: [leaf('t-g2', 'VECTOR')],
        },
        {
          id: 'p-flat',
          name: 'PipeTrace',
          threads: [leaf('t-flat', 'Core0.Cube/SCALAR')],
        },
      ],
    };
    const nested = nestCardTreeFromFlatCorePipes(flat);
    expect(nested.processes[0]!.threads.map((t) => t.name)).toEqual(['Card0', 'Card1']);
    const card0 = nested.processes[0]!.threads[0]!;
    expect(card0.children!.map((c) => c.name)).toEqual(['Core1_0', 'Core2_0']);
    const names = nested.processes[0]!.threads.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('nestCardTreeFromFlatCorePipes mixed group0+group2 plus flat does not collide on Card2', () => {
    const leaf = (id: string, name: string): SwimThread => ({
      id,
      name,
      events: [{ id: `e-${id}`, name: 'op', startTime: 0, duration: 1 }],
    });
    const nested = nestCardTreeFromFlatCorePipes({
      minTime: 0,
      maxTime: 10,
      metadata: { nestCardTree: true },
      processes: [
        {
          id: 'p-group0.veccore0',
          name: 'Process group0.veccore0',
          threads: [leaf('t-g0', 'VECTOR')],
        },
        {
          id: 'p-group2.veccore0',
          name: 'Process group2.veccore0',
          threads: [leaf('t-g2', 'VECTOR')],
        },
        {
          id: 'p-flat',
          name: 'PipeTrace',
          threads: [leaf('t-flat', 'Core0.Cube/SCALAR')],
        },
      ],
    });
    expect(nested.processes[0]!.threads.map((t) => t.name)).toEqual(['Card0', 'Card1']);
    expect(nested.processes[0]!.threads[0]!.children!.map((c) => c.name)).toEqual([
      'Core0_0',
      'Core2_0',
    ]);
  });

  it('nestCardTreeFromFlatCorePipes keeps unmatched process_name as sibling Card', () => {
    const nested = nestCardTreeFromFlatCorePipes({
      minTime: 0,
      maxTime: 10,
      processes: [
        {
          id: 'p-group0.veccore0',
          name: 'Process group0.veccore0',
          threads: [
            {
              id: 't-v',
              name: 'VECTOR',
              events: [{ id: 'e1', name: 'VECTOR', startTime: 0, duration: 1 }],
            },
          ],
        },
        {
          id: 'p-util',
          name: 'AICore utilization',
          threads: [
            {
              id: 't-aic',
              name: 'AIC',
              events: [],
              counter: { points: [{ t: 0, v: 50 }], yMax: 100 },
            },
          ],
        },
      ],
    });
    expect(nested.processes[0]!.threads.map((t) => t.name)).toEqual([
      'Card0',
      'AICore utilization',
    ]);
  });

  it('nestCardTreeFromFlatCorePipes leaves CoreN.Unit/PIPE flat without nestCardTree flag', () => {
    const flat: SwimlaneModel = {
      minTime: 0,
      maxTime: 10,
      processes: [
        {
          id: '1',
          name: 'P',
          threads: [
            {
              id: 't-1-1',
              name: 'Core0.Cube/SCALAR',
              events: [{ id: 'e1', name: 'op', startTime: 0, duration: 1 }],
            },
          ],
        },
      ],
    };
    expect(nestCardTreeFromFlatCorePipes(flat)).toBe(flat);
  });

  it('nestCardTreeFromFlatCorePipes no-ops on AIV pipe-state names', () => {
    const flat: SwimlaneModel = {
      minTime: 0,
      maxTime: 10,
      processes: [
        {
          id: '1',
          name: 'P',
          threads: [
            {
              id: 't-1-1',
              name: 'AIV0/PIPE_V/status',
              events: [{ id: 'e1', name: 'op', startTime: 0, duration: 1 }],
            },
          ],
        },
      ],
    };
    expect(nestCardTreeFromFlatCorePipes(flat)).toBe(flat);
  });
});
