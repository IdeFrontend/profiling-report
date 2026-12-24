import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_GUIDE_URL,
  DEFAULT_USER_GUIDE_URL_EN,
  defaultUserGuideUrl,
} from './userGuide';

describe('defaultUserGuideUrl', () => {
  it('returns the Chinese guide when locale is omitted or zh*', () => {
    expect(defaultUserGuideUrl()).toBe(DEFAULT_USER_GUIDE_URL);
    expect(defaultUserGuideUrl('zh-CN')).toBe(DEFAULT_USER_GUIDE_URL);
  });

  it('returns the English guide for en* locale', () => {
    expect(defaultUserGuideUrl('en')).toBe(DEFAULT_USER_GUIDE_URL_EN);
    expect(defaultUserGuideUrl('en-US')).toBe(DEFAULT_USER_GUIDE_URL_EN);
  });
});
