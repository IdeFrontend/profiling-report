export const NS = 'dsh-profiling-report'

export const DICTS: Record<string, Record<string, string>> = {
  en: {
    previewTitle: 'Profiling report',
    converting: 'Converting .npu-rep to HTML…',
    convertFailed: 'Could not convert this report',
    retry: 'Retry',
    hint: 'Interactive HTML preview requires Coding Tools interactive HTML. Static mode strips scripts and cannot run the viewer.',
    missingPath: 'No file path available for this tab.',
  },
  zh: {
    previewTitle: '性能报告',
    converting: '正在将 .npu-rep 转为 HTML…',
    convertFailed: '无法转换该报告',
    retry: '重试',
    hint: '交互式 HTML 预览需要开启 Coding Tools 的交互 HTML。静态模式会剥离脚本，无法运行查看器。',
    missingPath: '此标签没有可用文件路径。',
  },
}

export type Translate = (key: string) => string
