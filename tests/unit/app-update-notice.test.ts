// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Options = { title: string; content: string; okText: string; onOk: () => void }
const { show, update } = vi.hoisted(() => ({
  show: vi.fn<(options: Options) => { update: (options: Options) => void }>(),
  update: vi.fn<(options: Options) => void>(),
}))
vi.mock('ant-design-vue', () => ({ Modal: { info: show } }))

async function openPage(buildId: string) {
  const hooks = new Map<string, (payload?: unknown) => void>()
  const onError = vi.fn()
  const reload = vi.fn()
  vi.stubGlobal('defineNuxtPlugin', (setup: unknown) => setup)
  vi.stubGlobal('useRuntimeConfig', () => ({ app: { buildId } }))
  vi.stubGlobal('useAppConfig', () => ({ releaseVersion: '0.1.1' }))
  vi.stubGlobal('useRouter', () => ({ onError }))
  vi.stubGlobal('reloadNuxtApp', reload)
  const { default: plugin } = await import('../../app/plugins/update-notice.client')
  await plugin({ hook: (name: string, fn: (payload?: unknown) => void) => hooks.set(name, fn) } as never)
  hooks.get('app:mounted')!()
  return {
    manifest: (id: string) => hooks.get('app:manifest:update')!({ id }),
    failedChunk(error: Error) {
      hooks.get('app:chunkError')!({ error })
      onError.mock.calls[0]![0](error, { fullPath: '/m/work?wo=42#part' })
    },
    reload,
  }
}

beforeEach(() => {
  localStorage.clear()
  show.mockReset().mockReturnValue({ update })
  update.mockReset()
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('部署更新通知', () => {
  it('首次访问建立基准，同一构建重复访问不弹窗', async () => {
    const page = await openPage('build-a')
    page.manifest('build-a')
    await openPage('build-a')
    expect(show).not.toHaveBeenCalled()
  })

  it('已打开的页面只在确定后刷新，确认最新构建后不重复提醒', async () => {
    const page = await openPage('build-a')
    page.manifest('build-b')
    page.manifest('build-b')
    page.manifest('build-c')
    page.failedChunk(new Error('stale asset'))
    expect(show).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]![0]).toMatchObject({ title: '有新版本可用', okText: '确定' })
    expect(page.reload).not.toHaveBeenCalled()
    update.mock.calls[0]![0].onOk()
    expect(page.reload).toHaveBeenCalledOnce()
    await openPage('build-c')
    expect(show).toHaveBeenCalledTimes(1)
  })

  it('关闭页面期间有更新则显示当前版本，确认后留在当前页', async () => {
    await openPage('old')
    const page = await openPage('new')
    const notice = show.mock.calls[0]![0]
    expect(notice.content).toContain('v0.1.1')
    notice.onOk()
    await openPage('new')
    expect(show).toHaveBeenCalledTimes(1)
    expect(page.reload).not.toHaveBeenCalled()
  })

  it('存储不可用时仍能确认在线更新，导航资源失败可以重试原目标', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied') })
    const page = await openPage('a')
    page.failedChunk(new Error('network'))
    expect(page.reload).not.toHaveBeenCalled()
    show.mock.calls[0]![0].onOk()
    expect(page.reload).toHaveBeenCalledWith({ path: '/m/work?wo=42#part', force: true })
    page.manifest('b')
    show.mock.calls[1]![0].onOk()
    expect(page.reload).toHaveBeenCalledTimes(2)
  })
})
