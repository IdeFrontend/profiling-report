import { describe, expect, it } from 'vitest';
import { gutterMetricLabel, laneCategoryLabel, resolveLocale, t } from './index';

describe('i18n', () => {
  it('defaults to zh-CN and accepts en / zh prefixes', () => {
    expect(resolveLocale()).toBe('zh-CN');
    expect(resolveLocale('en-US')).toBe('en');
    expect(resolveLocale('zh-TW')).toBe('zh-CN');
    expect(resolveLocale('fr')).toBe('zh-CN');
  });

  it('resolves chrome strings for both locales', () => {
    expect(t('searchPlaceholder', 'zh-CN')).toBe('搜索');
    expect(t('searchPlaceholder', 'en')).toBe('Search');
    expect(t('resizeLaneGutter', 'en')).toBe('Resize lane gutter');
    expect(t('memoryTopology', 'zh-CN')).toBe('内存拓扑');
    expect(t('fullscreen', 'zh-CN')).toBe('全屏');
    expect(t('fullscreen', 'en')).toBe('Full screen');
    expect(t('hardwareInfoMissing', 'en')).toBe('Missing hardware info');
    expect(t('hardwareInfoMissing', 'zh-CN')).toBe('缺少 hardware info');
    expect(t('focusMeasureRange', 'en')).toBe('Focus measure range');
    expect(t('focusMeasureRange', 'zh-CN')).toBe('聚焦度量范围');
    expect(t('userGuide', 'zh-CN')).toBe('用户指南');
    expect(t('userGuide', 'en')).toBe('User guide');
    expect(t('exportHtml', 'zh-CN')).toBe('下载 HTML 报告');
    expect(t('exportHtml', 'en')).toBe('Download HTML Report');
    expect(t('exportHtmlPreparing', 'en')).toBe('Preparing report…');
    expect(t('exportHtmlCancel', 'zh-CN')).toBe('取消');
    // Source sketch chrome stays English; icon-button tooltips localize.
    expect(t('sourceFile', 'zh-CN')).toBe('Source');
    expect(t('sourceFindNext', 'zh-CN')).toBe('跳到对应指标列中下一个有数据的行。');
    expect(t('sourceFindNext', 'en')).toBe(
      'Navigate to the next row with data in the corresponding metric column.',
    );
    expect(t('sourceFindPrev', 'en')).toBe(
      'Navigate to the previous row with data in the corresponding metric column.',
    );
    expect(t('sourceNavHighest', 'en')).toBe(
      'Navigate to the row with the highest value in the corresponding metric column.',
    );
    expect(t('sourceNavLowest', 'en')).toBe(
      'Navigate to the row with the lowest value in the corresponding metric column.',
    );
    expect(t('sourceNavLowest', 'zh-CN')).toBe('跳到对应指标列中值最小的行。');
    expect(t('sourceSortAsc', 'en')).toBe(
      'Navigate to the row with the next higher value in the corresponding metric column.',
    );
    expect(t('sourceSortDesc', 'en')).toBe(
      'Navigate to the row with the next lower value in the corresponding metric column.',
    );
    expect(t('sourceSortDesc', 'zh-CN')).toBe('跳到对应指标列中下一个更小值的行。');
    // DATA-60 Roofline | Throughput tabs + Speed Of Light card. The new labels
    // are localized for both product locales (the 1130 mock is not the full
    // paradigm): Roofline stays as the model name, Throughput is 吞吐量 in
    // zh-CN; Cube / Vector stay English unit names, Memory is 内存.
    expect(t('rooflineTabRoofline', 'zh-CN')).toBe('Roofline');
    expect(t('rooflineTabRoofline', 'en')).toBe('Roofline');
    expect(t('rooflineTabThroughput', 'zh-CN')).toBe('吞吐量');
    expect(t('rooflineTabThroughput', 'en')).toBe('Throughput');
    expect(t('rooflineTabsLabel', 'zh-CN')).toBe('Roofline / 吞吐量');
    expect(t('rooflineTabsLabel', 'en')).toBe('Roofline / Throughput');
    expect(t('solTitle', 'zh-CN')).toBe('光速（SOL）[%]');
    expect(t('solTitle', 'en')).toBe('Speed Of Light (SOL) [%]');
    expect(t('solTitle', 'en')).toContain('(SOL)');
    expect(t('solCube', 'zh-CN')).toBe('Cube');
    expect(t('solCube', 'en')).toBe('Cube');
    expect(t('solVector', 'en')).toBe('Vector');
    expect(t('solMemory', 'zh-CN')).toBe('内存');
    expect(t('solMemory', 'en')).toBe('Memory');
    expect(t('solPercent', 'zh-CN')).toBe('SOL');
    expect(t('solPercent', 'en')).toBe('SOL');
    expect(t('solLevel', 'zh-CN')).toBe('内存层级');
    expect(t('solLevel', 'en')).toBe('Memory level');
    expect(t('solPipeBasis', 'zh-CN')).toBe('流水线活跃 / 总耗时（pipe active / elapsed）');
    expect(t('solPipeBasis', 'en')).toBe('pipe active / elapsed');
    expect(t('solAchievedPeak', 'zh-CN')).toBe('达到带宽 / 峰值带宽（achieved / peak）');
    expect(t('solAchievedPeak', 'en')).toBe('achieved / peak');
  });

  it('localizes lane category labels when categoryKey is set', () => {
    expect(laneCategoryLabel('comm', '通信', 'en')).toBe('Comm');
    expect(laneCategoryLabel('compute', '计算', 'en')).toBe('Compute');
    expect(laneCategoryLabel('hbm', '储存HBM', 'en')).toBe('HBM storage');
    expect(laneCategoryLabel('comm', '通信', 'zh-CN')).toBe('通信');
    expect(laneCategoryLabel(undefined, 'Core0.Cube', 'en')).toBe('Core0.Cube');
  });

  it('localizes Card gutter metric labels for zh-CN and en', () => {
    expect(gutterMetricLabel('clockCycle', 'zh-CN')).toBe('时钟周期');
    expect(gutterMetricLabel('utilization', 'zh-CN')).toBe('利用率');
    expect(gutterMetricLabel('clockCycle', 'en')).toBe('Clock Cycle');
    expect(gutterMetricLabel('utilization', 'en')).toBe('Utilization');
    expect(t('gutterMetricFor', 'en').replace('{name}', 'Card0')).toBe('Gutter metric for Card0');
    expect(t('gutterMetricFor', 'zh-CN').replace('{name}', 'Card0')).toBe('Card0 的泳道指标');
  });
});
