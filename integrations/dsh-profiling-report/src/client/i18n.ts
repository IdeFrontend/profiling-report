export const NS = 'dsh-profiling-report'

export const DICTS: Record<string, Record<string, string>> = {
  en: {
    previewTitle: 'Profiling report',
    converting: 'Converting .npu-rep to HTML…',
    convertFailed: 'Could not convert this report',
    retry: 'Retry',
    hint: 'Interactive HTML preview requires Coding Tools interactive HTML. Static mode strips scripts and cannot run the viewer.',
    missingPath: 'No file path available for this tab.',
    cannbotConfirmTitle: 'Inject into the session to start the analysis',
    cannbotScope: 'Scope',
    cannbotPayload: 'Payload',
    cannbotBytes: '{n} bytes',
    cannbotConfirm: 'Confirm injection',
    cannbotCancel: 'Cancel',
    cannbotSent: 'Injected into the session (queue mode); the Agent will start the analysis.',
    cannbotFailed: 'Injection failed',
    cannbotQueueNote: 'Queued into the current session via remote.session.prompt; sent after confirmation.',
    cannbotNoSession: 'No active session id on this tab; open the report inside a Harness session.',
    cannbotNoRemote: 'remote.session unavailable (plugin inject requires remote + remote.session).',
  },
  zh: {
    previewTitle: '性能报告',
    converting: '正在将 .npu-rep 转为 HTML…',
    convertFailed: '无法转换该报告',
    retry: '重试',
    hint: '交互式 HTML 预览需要开启 Coding Tools 的交互 HTML。静态模式会剥离脚本，无法运行查看器。',
    missingPath: '此标签没有可用文件路径。',
    cannbotConfirmTitle: '注入会话发起分析',
    cannbotScope: '分析范围',
    cannbotPayload: '载荷',
    cannbotBytes: '{n} 字节',
    cannbotConfirm: '确认注入',
    cannbotCancel: '取消',
    cannbotSent: '已注入会话（queue 模式），Agent 将开始分析。',
    cannbotFailed: '注入失败',
    cannbotQueueNote: '经 remote.session.prompt（queue 模式）入列当前会话；确认后发送。',
    cannbotNoSession: '当前标签没有会话 id；请在 Harness 会话中打开报告。',
    cannbotNoRemote: 'remote.session 不可用（需 inject remote + remote.session）。',
  },
}

export type Translate = (key: string, params?: Record<string, string | number>) => string
