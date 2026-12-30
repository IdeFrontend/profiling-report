import { expect, it, vi } from 'vitest'
import { createApp, defineComponent, h } from 'vue'
import HostApp from '../../viewer/HostApp.vue'

vi.mock('@profiling-report', () => ({
  ProfilingReport: defineComponent({
    props: { theme: String },
    setup: (props) => () => h('span', { 'data-report-theme': props.theme }),
  }),
  createBaselinesHost: () => ({}),
}))

it('updates the mounted report when Harness switches themes', async () => {
  const target = document.createElement('div')
  document.body.appendChild(target)
  document.body.style.colorScheme = 'light'
  const app = createApp(HostApp, { model: { source: new ArrayBuffer(1) } })

  try {
    app.mount(target)
    const report = target.querySelector('[data-report-theme]')!
    expect(report.getAttribute('data-report-theme')).toBe('light')

    document.body.setAttribute('data-ds-dark-theme', '')
    await vi.waitFor(() => expect(report.getAttribute('data-report-theme')).toBe('dark'))

    document.body.removeAttribute('data-ds-dark-theme')
    await vi.waitFor(() => expect(report.getAttribute('data-report-theme')).toBe('light'))
    expect(target.querySelector('[data-report-theme]')).toBe(report)
  } finally {
    app.unmount()
    target.remove()
    document.body.style.removeProperty('color-scheme')
    document.body.removeAttribute('data-ds-dark-theme')
  }
})
