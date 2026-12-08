import { describe, expect, it } from 'vitest';
import {
  cardCoreKey,
  cardCoreShown,
  cardFilterEntries,
  OVERVIEW_CHARTS_CARD_ID,
  coreCheckState,
  filterSwimlaneCardCores,
  hiddenKeysForCard,
  wholeCardKey,
  type CardCoreGroup,
} from '../../src/domain/cardCoreFilter';
import type { SwimlaneModel, SwimProcess, SwimThread } from '../../src/domain/types';

function core(id: string, name: string): SwimThread {
  return {
    id,
    name,
    events: [],
    children: [
      {
        id: `${id}/pipe`,
        name: 'SCALAR',
        events: [{ id: `${id}-e`, name: 'op', startTime: 0, duration: 4 }],
      },
    ],
  };
}

function card(id: string, name: string, threads: SwimThread[]): SwimProcess {
  return { id, name, threads };
}

function coreGroups(source: SwimlaneModel): CardCoreGroup[] {
  return cardFilterEntries(source).flatMap((entry) => (entry.kind === 'core' ? [entry] : []));
}

function model(): SwimlaneModel {
  return {
    minTime: 0,
    maxTime: 100,
    processes: [
      card('card0', 'Card0', [
        { id: 'card0/comm', name: '通信', events: [] },
        {
          id: 'card0/compute',
          name: '计算',
          events: [],
          children: [core('card0/c0', 'Core0.Cube'), core('card0/c1', 'Core1.Cube')],
        },
        { id: 'card0/flat', name: 'Core2.Vec0/SCALAR', events: [{ id: 'flat-e', name: 'f', startTime: 0, duration: 1 }] },
      ]),
      card('card1', 'Card1', [
        {
          id: 'card1/compute',
          name: '计算',
          events: [],
          children: [core('card1/c0', 'Core0.Vec0'), core('card1/c1', 'Core1.Vec0')],
        },
      ]),
      card('other', 'Other', [
        { id: 'other/lane', name: 'HBM', events: [{ id: 'other-e', name: 'x', startTime: 0, duration: 1 }] },
      ]),
    ],
  };
}

describe('cardCoreFilter', () => {
  it('lists filter rows in gutter order: cores at first card, ungrouped cards in place', () => {
    const groups = coreGroups(model());
    expect(groups.map((group) => group.coreId)).toEqual(['0', '1', '2']);
    expect(groups[0]!.cards.map((card) => card.name)).toEqual(['Card0', 'Card1']);
    expect(groups[1]!.cards.map((card) => card.id)).toEqual(['card0', 'card1']);
    expect(groups[2]!.cards.map((card) => card.id)).toEqual(['card0']);
    expect(
      cardFilterEntries(model()).flatMap((entry) => (entry.kind === 'card' ? [entry.card] : [])),
    ).toEqual([{ id: 'other', name: 'Other' }]);

    const source = model();
    source.processes = [source.processes[2]!, source.processes[0]!];
    source.processes[1]!.threads[1]!.children = [
      core('card0/c2', 'Core2.Cube'),
      core('card0/c0', 'Core0.Cube'),
    ];
    expect(cardFilterEntries(source).map((entry) => (
      entry.kind === 'card' ? entry.card.id : `core:${entry.coreId}`
    ))).toEqual(['other', 'core:2', 'core:0']);
    expect(hiddenKeysForCard(model(), OVERVIEW_CHARTS_CARD_ID)).toEqual([
      cardCoreKey(OVERVIEW_CHARTS_CARD_ID, ''),
    ]);
    expect(hiddenKeysForCard(model(), 'other')).toEqual([cardCoreKey('other', '')]);
    expect(hiddenKeysForCard(model(), 'card0')).toEqual([wholeCardKey('card0')]);
    expect(hiddenKeysForCard(model(), 'missing')).toEqual([]);
  });

  it('core check state is all, some, or none from the hidden set', () => {
    const group = coreGroups(model())[0]!;
    const hidden = new Set<string>();
    expect(coreCheckState(group, hidden)).toBe('all');
    hidden.add(cardCoreKey('card0', '0'));
    expect(coreCheckState(group, hidden)).toBe('some');
    hidden.add(cardCoreKey('card1', '0'));
    expect(coreCheckState(group, hidden)).toBe('none');
  });

  it('hides one card under one core and drops a card only when nothing paintable remains', () => {
    const source = model();
    expect(filterSwimlaneCardCores(source, new Set())).toBe(source);
    expect(filterSwimlaneCardCores(source, new Set([cardCoreKey('card0', '9')]))).toBe(source);

    const hiddenOne = filterSwimlaneCardCores(source, new Set([cardCoreKey('card0', '1')]));
    const card0 = hiddenOne.processes.find((proc) => proc.id === 'card0')!;
    const compute = card0.threads.find((thread) => thread.id === 'card0/compute')!;
    expect(compute.children?.map((thread) => thread.name)).toEqual(['Core0.Cube']);
    expect(hiddenOne.processes.find((proc) => proc.id === 'card1')!.threads[0]!.children).toHaveLength(2);
    expect(hiddenOne.processes.find((proc) => proc.id === 'other')).toBe(source.processes[2]);

    const hiddenOther = filterSwimlaneCardCores(source, new Set([cardCoreKey('other', '')]));
    expect(hiddenOther.processes.map((proc) => proc.id)).toEqual(['card0', 'card1']);

    const mixed = model();
    mixed.processes[0]!.threads.push({
      id: 'card0/trace',
      name: 'trace',
      events: [{ id: 'trace-e', name: 'keep', startTime: 0, duration: 2 }],
    });
    const hiddenWhole = filterSwimlaneCardCores(mixed, new Set(hiddenKeysForCard(mixed, 'card0')));
    expect(hiddenWhole.processes.map((proc) => proc.id)).toEqual(['card1', 'other']);
    expect(cardCoreShown(new Set([wholeCardKey('card0')]), 'card0', '0')).toBe(false);
    expect(coreCheckState(coreGroups(model())[0]!, new Set([wholeCardKey('card0')]))).toBe('some');

    const hiddenAll = filterSwimlaneCardCores(
      source,
      new Set([cardCoreKey('card0', '0'), cardCoreKey('card0', '1'), cardCoreKey('card0', '2')]),
    );
    expect(hiddenAll.processes.map((proc) => proc.id)).toEqual(['card1', 'other']);

    const withEvent = model();
    withEvent.processes[0]!.threads.push({
      id: 'card0/real',
      name: 'trace',
      events: [{ id: 'real-e', name: 'keep', startTime: 0, duration: 2 }],
    });
    const kept = filterSwimlaneCardCores(
      withEvent,
      new Set([cardCoreKey('card0', '0'), cardCoreKey('card0', '1'), cardCoreKey('card0', '2')]),
    );
    const keptCard = kept.processes.find((proc) => proc.id === 'card0')!;
    expect(keptCard.threads.map((thread) => thread.id)).toEqual(['card0/comm', 'card0/real']);
  });

  it('keeps a card when the only surviving lane is a counter, a summary, or a core', () => {
    const counter = { points: [{ t: 0, v: 1 }], yMax: 1 };
    const summary = [{ id: 's', name: 's', startTime: 0, duration: 1 }];
    const lanes: SwimThread[] = [
      { id: 'keep-counter', name: 'trace', events: [], counter },
      { id: 'keep-series', name: 'trace', events: [], counterSeries: [counter] },
      { id: 'keep-summary', name: 'trace', events: [], summaryEvents: summary },
      { id: 'keep-core', name: 'Core0.Cube', events: [] },
    ];
    for (const lane of lanes) {
      const source: SwimlaneModel = {
        minTime: 0,
        maxTime: 100,
        processes: [
          card('card0', 'Card0', [
            core('card0/c1', 'Core1.Cube'),
            lane,
          ]),
        ],
      };
      const filtered = filterSwimlaneCardCores(source, new Set([cardCoreKey('card0', '1')]));
      expect(filtered.processes.map((proc) => proc.id)).toEqual(['card0']);
      const kept = filtered.processes[0]!.threads.find((thread) => thread.id === lane.id);
      expect(kept).toBe(lane);
    }
  });

  it('keeps a card whose surviving lanes sit under a folder', () => {
    const source: SwimlaneModel = {
      minTime: 0,
      maxTime: 100,
      processes: [
        card('c', 'C', [
          {
            id: 'c/folder',
            name: '计算',
            events: [],
            children: [core('c/c0', 'Core0.Cube'), core('c/c1', 'Core1.Cube')],
          },
        ]),
      ],
    };
    const filtered = filterSwimlaneCardCores(source, new Set([cardCoreKey('c', '1')]));
    expect(filtered.processes.map((proc) => proc.id)).toEqual(['c']);
    expect(filtered.processes[0]!.threads[0]!.children?.map((thread) => thread.name)).toEqual(['Core0.Cube']);
  });

  it('groups AIC_ and AIV{n}_ cards by that prefix and drops only the hidden card', () => {
    const lane = (id: string): SwimThread => ({
      id,
      name: 'pipe',
      events: [{ id: `${id}-e`, name: 'op', startTime: 0, duration: 1 }],
    });
    const source: SwimlaneModel = {
      minTime: 0,
      maxTime: 100,
      processes: [
        card('a0', 'AIV0_SCALAR (simd_instr)', [lane('a0')]),
        card('a1', 'AIV1_SCALAR (simd_instr)', [lane('a1')]),
        card('a0b', 'AIV0_MTE2 (mte2_instr)', [lane('a0b')]),
        card('aic', 'AIC_CUBE (cube_instr)', [lane('aic')]),
        card('plain', 'Other', [lane('plain')]),
        card('lane', 'AIV0_WITH_LANE', [core('lane/c0', 'Core3.Cube')]),
      ],
    };
    expect(cardFilterEntries(source).map((entry) => (
      entry.kind === 'card'
        ? entry.card.id
        : `${entry.coreId}:${entry.cards.map((item) => item.id).join(',')}`
    ))).toEqual(['AIV0:a0,a0b', 'AIV1:a1', 'AIC:aic', 'plain', '3:lane']);

    const hidden = filterSwimlaneCardCores(source, new Set([cardCoreKey('a0', 'AIV0')]));
    expect(hidden.processes.map((proc) => proc.id)).toEqual(['a1', 'a0b', 'aic', 'plain', 'lane']);
    expect(filterSwimlaneCardCores(source, new Set([cardCoreKey('lane', 'AIV0')]))).toBe(source);
  });
});
