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
    // Source view labels follow the 1230 v215 design (#501/#502/#508).
    expect(t('sourceFile', 'zh-CN')).toBe('来源');
    expect(t('sourceFile', 'en')).toBe('Source');
    expect(t('sourceNavigateBy', 'zh-CN')).toBe('导航方式');
    expect(t('sourceNavigateBy', 'en')).toBe('Navigate By');
    expect(t('sourceViewCaption', 'zh-CN')).toBe('视图');
    expect(t('sourceViewCaption', 'en')).toBe('View');
    expect(t('sourceViewBoth', 'zh-CN')).toBe('来源和 SASS');
    expect(t('sourceViewBoth', 'en')).toBe('Source and SASS');
    expect(t('sourceColumnAddress', 'zh-CN')).toBe('地址');
    expect(t('sourceColumnAssembly', 'zh-CN')).toBe('程序集');
    expect(t('sourceColumnInstructionsExecuted', 'zh-CN')).toBe('指令执行');
    expect(t('sourceNavInstructionsExecuted', 'zh-CN')).toBe('指令已执行');
    expect(t('sourceColumnSamplingStall', 'zh-CN')).toBe('采样停滞');
    expect(t('sourceColumnWarpOccupancy', 'zh-CN')).toBe('Warp占用率');
    expect(t('sourceColumnWarpOccupancy', 'en')).toBe('Warp Occupancy');
    expect(t('sourceColumnSimdStallSampling', 'zh-CN')).toBe('SIMD 停顿采样');
    expect(t('sourceColumnSimdStallSampling', 'en')).toBe('SIMD Stall Sampling');
    expect(t('sourceColumnInstructionTicks', 'zh-CN')).toBe('指令周期');
    expect(t('sourceColumnRelativeTime', 'zh-CN')).toBe('相对时间');
    expect(t('sourceColumnVectorUtilization', 'zh-CN')).toBe('Vector利用率');
    expect(t('sourceColumnCacheLineCount', 'zh-CN')).toBe('缓存行数量');
    expect(t('sourceColumnCacheLineUtilization', 'zh-CN')).toBe('缓存行利用率');
    expect(t('sourceColumnUbBankConflict', 'zh-CN')).toBe('UB Bank冲突');
    expect(t('sourceColumnActiveThreads', 'zh-CN')).toBe('活跃线程');
    expect(t('sourceColumnCrossInstructionBankConflicts', 'zh-CN')).toBe('跨指令Bank冲突');
    expect(t('sourceColumnInstructionTicks', 'en')).toBe('Instruction Ticks');
    expect(t('sourceColumnCrossInstructionBankConflicts', 'en')).toBe(
      'Cross-Instruction Bank Conflicts',
    );
    expect(t('sourceTipTotalCount', 'zh-CN')).toBe('总指令数：');
    expect(t('sourceTipTotalCount', 'en')).toBe('Total Instructions Count:');
    expect(t('sourceTipCategory', 'zh-CN')).toBe('类别');
    expect(t('sourceTipCategory', 'en')).toBe('Category');
    expect(t('sourceTipCount', 'zh-CN')).toBe('数量');
    expect(t('sourceTipCount', 'en')).toBe('Count');
    expect(t('sourceTipMetric', 'zh-CN')).toBe('度量');
    expect(t('sourceTipMetric', 'en')).toBe('Metric');
    expect(t('sourceTipValue', 'zh-CN')).toBe('值');
    expect(t('sourceTipValue', 'en')).toBe('Value');
    expect(t('sourceTipTotalSample', 'zh-CN')).toBe('总样本数：');
    expect(t('sourceTipTotalSample', 'en')).toBe('Total Sample Count:');
    expect(t('sourceTipTotalSampleSimd', 'zh-CN')).toBe('总样本数:');
    expect(t('sourceTipTotalSampleSimd', 'en')).toBe('Total Sample Count:');
    expect(t('sourceTipSimdMetric', 'zh-CN')).toBe('类别');
    expect(t('sourceTipSimdMetric', 'en')).toBe('Metric');
    expect(t('sourceTipPercentage', 'zh-CN')).toBe('百分比');
    expect(t('sourceTipPercentage', 'en')).toBe('Percentage');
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
    expect(t('overviewColumnOpName', 'zh-CN')).toBe('算子名称');
    expect(t('overviewColumnOpType', 'zh-CN')).toBe('算子类型');
    expect(t('overviewColumnDemangledName', 'zh-CN')).toBe('解构名称');
    expect(t('overviewColumnTaskDuration', 'zh-CN')).toBe('任务时长');
    expect(t('overviewColumnBlockDim', 'zh-CN')).toBe('块维度');
    expect(t('overviewColumnGridSize', 'zh-CN')).toBe('网格大小');
    expect(t('overviewColumnBlockSize', 'zh-CN')).toBe('区块容量');
    expect(t('overviewColumnOpName', 'en')).toBe('OpName');
    expect(t('summaryCategoryPipeUtilization', 'zh-CN')).toBe('管道利用率');
    expect(t('summaryCategoryArithmeticUtilization', 'zh-CN')).toBe('算术利用率');
    expect(t('summaryCategoryResourceConflictRatio', 'zh-CN')).toBe('资源冲突比率');
    expect(t('summaryCategoryPipeUtilization', 'en')).toBe('PipeUtilization');
    expect(t('parameter', 'zh-CN')).toBe('参数');
    expect(t('parameter', 'en')).toBe('Parameter');
    expect(t('relevant', 'zh-CN')).toBe('相关联的');
    expect(t('relevant', 'en')).toBe('Relevent');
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
