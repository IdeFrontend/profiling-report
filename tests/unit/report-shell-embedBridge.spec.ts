import { describe, expect, it, vi } from 'vitest';
import {
  buildOutMessage,
  EMBED_IN_SOURCE,
  EMBED_OUT_SOURCE,
  isEmbedded,
  parseInboundMessage,
  postToParent,
} from '../../report-shell/embedBridge';

describe('report-shell embedBridge', () => {
  it('builds outbound envelopes', () => {
    expect(buildOutMessage('open-cannwork')).toEqual({
      source: EMBED_OUT_SOURCE,
      v: 1,
      type: 'open-cannwork',
    });
    expect(buildOutMessage('cannbot-request', { scope: 'summary' })).toEqual({
      source: EMBED_OUT_SOURCE,
      v: 1,
      type: 'cannbot-request',
      payload: { scope: 'summary' },
    });
  });

  it('parses inbound host messages and ignores garbage', () => {
    expect(parseInboundMessage(null)).toBeNull();
    expect(parseInboundMessage({ source: 'other', v: 1, type: 'set-report-meta' })).toBeNull();
    expect(parseInboundMessage({
      source: EMBED_IN_SOURCE,
      v: 1,
      type: 'set-report-meta',
      path: '/abs/op.npu-rep',
    })).toMatchObject({ type: 'set-report-meta', path: '/abs/op.npu-rep' });
    expect(parseInboundMessage({
      source: EMBED_IN_SOURCE,
      v: 1,
      type: 'cannbot-sessions',
      sessions: { summary: { sessionId: 's1', status: 'running' } },
    })).toMatchObject({
      type: 'cannbot-sessions',
      sessions: { summary: { sessionId: 's1', status: 'running' } },
    });
  });

  it('posts to parent only when embedded', () => {
    const parent = { postMessage: vi.fn() };
    const top = { parent } as unknown as Window;
    Object.defineProperty(top, 'parent', { value: parent });
    // same window → not embedded
    const lone = {} as Window;
    Object.defineProperty(lone, 'parent', { value: lone });
    expect(isEmbedded(lone)).toBe(false);
    expect(postToParent('open-cannwork', undefined, lone)).toBe(false);

    expect(isEmbedded(top)).toBe(true);
    expect(postToParent('open-cannbot-stop', 'compute', top)).toBe(true);
    expect(parent.postMessage).toHaveBeenCalledWith(
      {
        source: EMBED_OUT_SOURCE,
        v: 1,
        type: 'open-cannbot-stop',
        payload: 'compute',
      },
      '*',
    );
  });

  it('rejects inbound envelopes that are not from the host source', () => {
    expect(parseInboundMessage({
      source: EMBED_OUT_SOURCE,
      v: 1,
      type: 'cannbot-sessions',
      sessions: {},
    })).toBeNull();
    expect(parseInboundMessage({
      source: EMBED_IN_SOURCE,
      v: 2,
      type: 'set-report-meta',
      path: '/x',
    })).toBeNull();
  });
});
