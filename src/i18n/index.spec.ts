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
    expect(t('sourceSearchPlaceholder', 'zh-CN')).toBe('搜索');
    expect(t('sourceSearchPlaceholder', 'en')).toBe('Search');
    expect(t('sourceDiffEnter', 'zh-CN')).toBe('源码对比');
    expect(t('sourceDiffEnter', 'en')).toBe('Compare source');
    expect(t('sourceDiffBaseline', 'zh-CN')).toBe('基线：');
    expect(t('sourceDiffBaseline', 'en')).toBe('Baseline');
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
    // Source tab chrome follows 1230 v215; `en` keeps the English copy.
    expect(t('sourceFile', 'zh-CN')).toBe('来源');
    expect(t('sourceFile', 'en')).toBe('Source');
    expect(t('sourceNavigateBy', 'zh-CN')).toBe('导航方式');
    expect(t('sourceViewCaption', 'zh-CN')).toBe('视图');
    expect(t('sourceViewBoth', 'zh-CN')).toBe('来源和 SASS');
    expect(t('sourceTipTotalCount', 'zh-CN')).toBe('总指令数：');
    expect(t('sourceTipCategory', 'zh-CN')).toBe('类别');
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
    // DATA-65 standalone Speed Of Light section. The labels are localized for
    // both product locales: Cube / Vector stay English unit names, Memory is
    // 内存 in zh-CN; the section title keeps the SOL acronym.
    expect(t('roofline', 'zh-CN')).toBe('Roofline 性能模型');
    expect(t('roofline', 'en')).toBe('Roofline performance model');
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
