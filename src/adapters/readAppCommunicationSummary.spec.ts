import { describe, expect, it } from 'vitest';
import { readAppCommunicationSummary } from './readAppCommunicationSummary';

const enc = (lines: unknown[]) =>
  new TextEncoder().encode(lines.map((obj) => JSON.stringify(obj)).join('\n'));

describe('readAppCommunicationSummary', () => {
  it('prefers All Devices when that row has a collected duration', () => {
    const got = readAppCommunicationSummary(
      enc([
        {
          category: 'DeviceCommunicationSummary',
          Scope: 'Device',
          'Device Id': 0,
          'Compute Duration(us)': 30,
          'Communication Duration(us)': 10,
          'Overlap Duration(us)': 10,
        },
        {
          category: 'AppCommunicationSummary',
          Scope: 'All Devices',
          'Device Id': 'All',
          'Compute Duration(us)': 40,
          'Communication Duration(us)': 12,
          'Overlap Duration(us)': 8,
          Status: 'complete',
        },
      ]),
    );
    expect(got).toEqual({ communicationUs: 12, overlapUs: 8 });
  });

  it('skips an all-zero All Devices row when a Device row has signal', () => {
    const got = readAppCommunicationSummary(
      enc([
        {
          category: 'DeviceCommunicationSummary',
          Scope: 'Device',
          'Device Id': 0,
          'Compute Duration(us)': 30,
          'Communication Duration(us)': 10,
          'Overlap Duration(us)': 10,
        },
        {
          category: 'AppCommunicationSummary',
          Scope: 'All Devices',
          'Device Id': 'All',
          'Compute Duration(us)': 0,
          'Communication Duration(us)': 0,
          'Overlap Duration(us)': 0,
          Status: 'complete',
        },
      ]),
    );
    expect(got).toEqual({ communicationUs: 10, overlapUs: 10 });
  });

  it('treats NA durations as absent and accepts the legacy basename payload', () => {
    const got = readAppCommunicationSummary(
      enc([
        {
          category: 'DeviceCommunicationSummary',
          'Communication Duration(us)': 'NA',
          'Overlap Duration(us)': 4,
          'Compute Duration(us)': 'NA',
        },
      ]),
    );
    expect(got).toEqual({ overlapUs: 4 });
  });

  it('returns undefined when every duration is NA or the payload is empty', () => {
    expect(
      readAppCommunicationSummary(
        enc([
          {
            category: 'DeviceCommunicationSummary',
            'Communication Duration(us)': 'NA',
            'Overlap Duration(us)': 'NA',
          },
        ]),
      ),
    ).toBeUndefined();
    expect(readAppCommunicationSummary()).toBeUndefined();
  });
});
