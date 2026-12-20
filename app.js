import { BaseApp } from '@zeppos/zml/base-app'
import { appPlugin as serviceAppPlugin } from '@zeppos/zml/3.0/module/app-service/plugin/app'

// Noetig, damit Seiten den Hintergrund-Dienst (app-service/auto_sync) steuern koennen.
BaseApp.use(serviceAppPlugin)

App(
  BaseApp({
    globalData: {},

    onCreate() {
      console.log('[MyPerformanceSync] app onCreate')
    },

    onDestroy() {
      console.log('[MyPerformanceSync] app onDestroy')
    },
  }),
)
