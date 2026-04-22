declare module 'node-notifier/notifiers/notificationcenter' {
  export type NotificationCenterConfig = {
    withFallback?: boolean
    customPath?: string
  }

  export type NotificationPayload = {
    title: string
    message: string
    wait?: boolean
    timeout?: number
  }

  export type NotificationCallback = (error: unknown, response: string) => void

  export default class NotificationCenter {
    constructor(config?: NotificationCenterConfig)
    notify(payload: NotificationPayload, callback?: NotificationCallback): unknown
  }
}
