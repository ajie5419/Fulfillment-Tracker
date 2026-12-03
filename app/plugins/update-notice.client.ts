import { Modal } from 'ant-design-vue'

const ACKNOWLEDGED_BUILD_KEY = 'ft:acknowledged-build'

export default defineNuxtPlugin(app => {
  if (import.meta.dev) return

  const { buildId } = useRuntimeConfig().app
  const { releaseVersion } = useAppConfig()
  let availableBuild: string | undefined
  let dialog: ReturnType<typeof Modal.info> | undefined

  function acknowledge(id: string) {
    try {
      localStorage.setItem(ACKNOWLEDGED_BUILD_KEY, id)
    } catch {
      // The live update prompt also works when browser storage is unavailable.
    }
  }

  function notify(title: string, content: string, confirm: () => void) {
    const options = {
      title, content, okText: '确定', centered: true, keyboard: false, maskClosable: false,
      onOk() {
        dialog = undefined
        confirm()
      },
    }
    if (dialog) dialog.update(options)
    else dialog = Modal.info(options)
  }

  app.hook('app:manifest:update', meta => {
    const id = meta?.id
    if (typeof id !== 'string' || !id || id === buildId || id === availableBuild) return
    availableBuild = id
    notify('有新版本可用', '点击「确定」刷新当前页面，加载新版本。', () => {
      acknowledge(id)
      reloadNuxtApp({ force: true })
    })
  })

  // Failed navigation can encounter a removed JS chunk before the next manifest check.
  const chunkErrors = new WeakSet<Error>()
  app.hook('app:chunkError', ({ error }) => {
    if (error instanceof Error) chunkErrors.add(error)
  })
  useRouter().onError((error, to) => {
    if (!chunkErrors.has(error) || availableBuild) return
    notify('页面资源加载失败', '点击「确定」重新加载要打开的页面。', () => {
      reloadNuxtApp({ path: to.fullPath, force: true })
    })
  })

  app.hook('app:mounted', () => {
    if (availableBuild) return
    let previous: string | null
    try {
      previous = localStorage.getItem(ACKNOWLEDGED_BUILD_KEY)
    } catch {
      return
    }
    if (!previous) acknowledge(buildId)
    else if (previous !== buildId) {
      notify('系统已更新', `当前版本为 v${releaseVersion}。点击「确定」继续使用。`, () => acknowledge(buildId))
    }
  })
})
