import { BaseApp } from '@zeppos/zml/base-app'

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
