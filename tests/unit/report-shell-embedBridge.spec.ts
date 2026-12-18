import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildOutMessage,
  buildShellReportMeta,
  EMBED_IN_SOURCE,
  EMBED_OUT_SOURCE,
  embedTargetOrigin,
  embedToken,
  isEmbedded,
  openUserGuide,
  parseInboundMessage,
  postOpenUserGuide,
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

  it('posts open-user-guide with the guide URL only when embedded', () => {
    const parent = { postMessage: vi.fn() };
    const top = { parent } as unknown as Window;
    const lone = {} as Window;
    Object.defineProperty(lone, 'parent', { value: lone });

    expect(postOpenUserGuide('https://example.test/guide', lone)).toBe(false);
    expect(postOpenUserGuide('https://example.test/guide', top)).toBe(true);
    expect(parent.postMessage).toHaveBeenCalledWith(
      {
        source: EMBED_OUT_SOURCE,
        v: 1,
        type: 'open-user-guide',
        payload: 'https://example.test/guide',
      },
      '*',
    );
    parent.postMessage.mockClear();
    for (const unsafe of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', '']) {
      expect(postOpenUserGuide(unsafe, top)).toBe(false);
    }
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it('opens the guide once: embedded posts only, standalone calls window.open once', () => {
    const parent = { postMessage: vi.fn() };
    const embeddedOpen = vi.fn();
    const embedded = {
      parent,
      open: embeddedOpen,
    } as unknown as Window;
    expect(openUserGuide('https://example.test/guide', embedded)).toBe(true);
    expect(parent.postMessage).toHaveBeenCalledTimes(1);
    expect(embeddedOpen).not.toHaveBeenCalled();

    const winOpen = vi.fn();
    const lone = { open: winOpen } as unknown as Window;
    Object.defineProperty(lone, 'parent', { value: lone });
    expect(openUserGuide('https://example.test/guide', lone)).toBe(true);
    expect(winOpen).toHaveBeenCalledTimes(1);
    expect(winOpen).toHaveBeenCalledWith(
      'https://example.test/guide',
      '_blank',
      'noopener,noreferrer',
    );

    winOpen.mockClear();
    parent.postMessage.mockClear();
    for (const unsafe of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi']) {
      expect(openUserGuide(unsafe, lone)).toBe(false);
      expect(openUserGuide(unsafe, embedded)).toBe(false);
    }
    expect(winOpen).not.toHaveBeenCalled();
    expect(parent.postMessage).not.toHaveBeenCalled();

    // App.vue must keep the shared handler wired to the ProfilingReport event.
    const appSource = readFileSync(resolve(process.cwd(), 'report-shell/App.vue'), 'utf8');
    expect(appSource).toMatch(/@open-user-guide="onOpenUserGuide"/);
    expect(appSource).toMatch(/function onOpenUserGuide\(url: string\): void \{\s*openUserGuide\(url\);/);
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

  it('uses the injected target origin and echoes the injected token', () => {
    const parent = { postMessage: vi.fn() };
    const top = {
      parent,
      __DSH_EMBED_ORIGIN__: 'https://dsh.example',
      __DSH_EMBED_TOKEN__: 'tok-1',
    } as unknown as Window;

    expect(embedTargetOrigin(top)).toBe('https://dsh.example');
    expect(embedToken(top)).toBe('tok-1');
    expect(postToParent('cannbot-request', { scope: 'summary' }, top)).toBe(true);
    expect(parent.postMessage).toHaveBeenCalledWith(
      {
        source: EMBED_OUT_SOURCE,
        v: 1,
        type: 'cannbot-request',
        payload: { scope: 'summary' },
        token: 'tok-1',
      },
      'https://dsh.example',
    );
  });

  it('requires the injected token on inbound host messages', () => {
    const envelope = {
      source: EMBED_IN_SOURCE,
      v: 1,
      type: 'set-report-meta',
      path: '/abs/op.npu-rep',
    };

    // Token configured: envelopes without it, or with a different one, are forged.
    expect(parseInboundMessage(envelope, 'tok-1')).toBeNull();
    expect(parseInboundMessage({ ...envelope, token: 'other' }, 'tok-1')).toBeNull();
    expect(parseInboundMessage({ ...envelope, token: 'tok-1' }, 'tok-1')).toMatchObject({
      type: 'set-report-meta',
      path: '/abs/op.npu-rep',
      token: 'tok-1',
    });
    // No token configured (standalone): legacy envelopes without a token still parse.
    expect(parseInboundMessage(envelope)).toMatchObject({ type: 'set-report-meta' });
    expect(parseInboundMessage(envelope, null)).toMatchObject({ type: 'set-report-meta' });
  });

  it('keeps the legacy wildcard target when the host configured no origin/token', () => {
    const parent = { postMessage: vi.fn() };
    const top = { parent } as unknown as Window;

    expect(embedTargetOrigin(top)).toBeNull();
    expect(embedToken(top)).toBeNull();
    expect(postToParent('cannbot-request', { scope: 'summary' }, top)).toBe(true);
    expect(parent.postMessage).toHaveBeenCalledWith(
      {
        source: EMBED_OUT_SOURCE,
        v: 1,
        type: 'cannbot-request',
        payload: { scope: 'summary' },
      },
      '*',
    );
  });

  it('treats empty injected globals as unset', () => {
    const lone = {
      __DSH_EMBED_ORIGIN__: '',
      __DSH_EMBED_TOKEN__: '',
    } as unknown as Window;
    expect(embedTargetOrigin(lone)).toBeNull();
    expect(embedToken(lone)).toBeNull();
  });

  it('adds the token to a built envelope only when one is supplied', () => {
    expect(buildOutMessage('open-cannwork', undefined, 'tok-1')).toEqual({
      source: EMBED_OUT_SOURCE,
      v: 1,
      type: 'open-cannwork',
      token: 'tok-1',
    });
  });

  it('does not fabricate a collectedAt timestamp for the shell report meta', () => {
    const meta = buildShellReportMeta('gelu.npu-rep', '/reports/gelu.npu-rep');
    expect(meta).toEqual({
      name: 'gelu.npu-rep',
      id: 'gelu.npu-rep',
      path: '/reports/gelu.npu-rep',
    });
    expect('collectedAt' in meta).toBe(false);
    expect(buildShellReportMeta('gelu.npu-rep').path).toBe('gelu.npu-rep');
  });
});
