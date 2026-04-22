import type { Plugin, PluginInput } from '@opencode-ai/plugin'
import NotificationCenter from 'node-notifier/notifiers/notificationcenter'

const SOUNDS = {
  success: '/System/Library/Sounds/Ping.aiff',
  error: '/System/Library/Sounds/Basso.aiff',
} as const

type Shell = PluginInput['$']
type Client = PluginInput['client']

type UnknownRecord = Record<string, unknown>

type GhosttyTarget = {
  windowID?: string
  tabID?: string
}

type SessionInfo = {
  title: string
  isSubagent: boolean
}

type SessionLifecycleDetails = {
  sessionId: string | undefined
  parentId: string | undefined
}

type MessageUpdatedDetails = {
  sessionId: string | undefined
  role: string | undefined
}

type InputRequestDetails = {
  sessionId: string | undefined
  permission: string | undefined
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null
}

function getString(source: unknown, key: string): string | undefined {
  if (!isRecord(source)) {
    return undefined
  }

  const value = Reflect.get(source, key)
  return typeof value === 'string' ? value : undefined
}

function getRecord(source: unknown, key: string): UnknownRecord | undefined {
  if (!isRecord(source)) {
    return undefined
  }

  const value = Reflect.get(source, key)
  return isRecord(value) ? value : undefined
}

function getEventType(event: unknown): string | undefined {
  return getString(event, 'type')
}

function getEventProperties(event: unknown): UnknownRecord | undefined {
  return getRecord(event, 'properties')
}

function getSessionLifecycleDetails(event: unknown): SessionLifecycleDetails {
  const properties = getEventProperties(event)
  const info = getRecord(properties, 'info')

  return {
    sessionId: getString(info, 'id') ?? getString(properties, 'sessionID'),
    parentId: getString(info, 'parentID'),
  }
}

function getMessageUpdatedDetails(event: unknown): MessageUpdatedDetails {
  const properties = getEventProperties(event)
  const info = getRecord(properties, 'info')

  return {
    sessionId: getString(properties, 'sessionID'),
    role: getString(info, 'role'),
  }
}

function getInputRequestDetails(event: unknown): InputRequestDetails {
  const properties = getEventProperties(event)

  return {
    sessionId: getString(properties, 'sessionID'),
    permission: getString(properties, 'permission'),
  }
}

async function getCurrentGhosttyTarget($: Shell): Promise<GhosttyTarget> {
  try {
    const script = [
      'tell application "Ghostty"',
      'if not frontmost then return ""',
      'set activeWindow to front window',
      'set activeTab to selected tab of activeWindow',
      'return (id of activeWindow) & "|" & (id of activeTab)',
      'end tell',
    ].join('\n')
    const result = (await $`osascript -e ${script}`.text()).trim()
    const [windowID, tabID] = result.split('|')

    if (!windowID || !tabID) {
      return {}
    }

    return { windowID, tabID }
  } catch {
    return {}
  }
}

async function isCurrentGhosttyTabFocused($: Shell, target: GhosttyTarget): Promise<boolean> {
  if (!target.windowID || !target.tabID) {
    return false
  }

  try {
    const script = [
      'tell application "Ghostty"',
      'if not frontmost then return ""',
      'set frontWindowID to id of front window',
      `if frontWindowID is not "${escapeAppleScriptString(target.windowID)}" then return "false"`,
      'set activeTab to selected tab of front window',
      `return ((id of activeTab) is "${escapeAppleScriptString(target.tabID)}") as string`,
      'end tell',
    ].join('\n')
    const result = await $`osascript -e ${script}`.text()
    return result.trim() === 'true'
  } catch {
    return false
  }
}

async function getSessionInfo(client: Client, sessionId?: string): Promise<SessionInfo> {
  if (!sessionId) {
    return { title: 'Unknown session', isSubagent: false }
  }

  try {
    const session = await client.session.get({ path: { id: sessionId } })
    return {
      title: session.data?.title ?? sessionId.slice(0, 8),
      isSubagent: !!session.data?.parentID,
    }
  } catch {
    return { title: sessionId.slice(0, 8), isSubagent: false }
  }
}

function escapeAppleScriptString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function ringTerminalBell(): void {
  const processValue = Reflect.get(globalThis, 'process')
  if (!isRecord(processValue)) {
    return
  }

  const stdoutValue = Reflect.get(processValue, 'stdout')
  if (!isRecord(stdoutValue)) {
    return
  }

  const writeValue = Reflect.get(stdoutValue, 'write')
  if (typeof writeValue === 'function') {
    Reflect.apply(writeValue, stdoutValue, ['\x07'])
  }
}

function getPermissionMessage(permission?: string): string {
  return permission ? `Permission required: ${permission}` : 'Permission required'
}

async function focusGhosttyTab($: Shell, target: GhosttyTarget): Promise<void> {
  const activateScript = 'tell application "Ghostty" to activate'

  if (!target.windowID || !target.tabID) {
    await $`osascript -e ${activateScript}`.catch(() => {})
    return
  }

  const focusScript = [
    'tell application "Ghostty"',
    'repeat with ghosttyWindow in windows',
    `if id of ghosttyWindow is "${escapeAppleScriptString(target.windowID)}" then`,
    'activate window ghosttyWindow',
    'repeat with ghosttyTab in tabs of ghosttyWindow',
    `if id of ghosttyTab is "${escapeAppleScriptString(target.tabID)}" then`,
    'select tab ghosttyTab',
    'activate window ghosttyWindow',
    'return',
    'end if',
    'end repeat',
    'end if',
    'end repeat',
    'activate',
    'end tell',
  ].join('\n')

  try {
    await $`osascript -e ${focusScript}`
  } catch {
    await $`osascript -e ${activateScript}`.catch(() => {})
  }
}

async function sendNotification(
  $: Shell,
  title: string,
  message: string,
  target: GhosttyTarget,
): Promise<void> {
  try {
    const notifier = new NotificationCenter({ withFallback: false })
    notifier.notify(
      {
        title,
        message,
        wait: true,
        timeout: 10,
      },
      (_error: unknown, response: string) => {
        if (response === 'activate' || response === 'click') {
          void focusGhosttyTab($, target)
        }
      },
    )
    return
  } catch {
    const script = `display notification "${escapeAppleScriptString(message)}" with title "${escapeAppleScriptString(title)}"`
    await $`osascript -e ${script}`
  }
}

async function notifyIfUnfocused(
  $: Shell,
  sound: string,
  title: string,
  message: string,
  target: GhosttyTarget,
): Promise<void> {
  if (await isCurrentGhosttyTabFocused($, target)) {
    return
  }

  ringTerminalBell()
  $`afplay ${sound}`.catch(() => {})
  await sendNotification($, title, message, target)
}

export const NotificationPlugin: Plugin = async ({ client, $ }) => {
  const sessionTargets = new Map<string, GhosttyTarget>()
  const subagentSessions = new Map<string, boolean>()

  async function rememberSessionTarget(sessionId?: string, force = false): Promise<void> {
    if (!sessionId) {
      return
    }

    if (!force && sessionTargets.has(sessionId)) {
      return
    }

    const target = await getCurrentGhosttyTarget($)
    if (target.windowID && target.tabID) {
      sessionTargets.set(sessionId, target)
    }
  }

  function getSessionTarget(sessionId?: string): GhosttyTarget {
    if (!sessionId) {
      return {}
    }

    return sessionTargets.get(sessionId) ?? {}
  }

  async function resolveSessionInfo(sessionId?: string): Promise<SessionInfo> {
    const session = await getSessionInfo(client, sessionId)
    if (sessionId) {
      subagentSessions.set(sessionId, session.isSubagent)
    }
    return session
  }

  return {
    event: async ({ event }) => {
      const eventType = getEventType(event)

      if (eventType === 'session.created' || eventType === 'session.updated') {
        const details = getSessionLifecycleDetails(event)
        const sessionId = details.sessionId
        const isSubagent = !!details.parentId

        if (sessionId) {
          subagentSessions.set(sessionId, isSubagent)
          if (!isSubagent) {
            await rememberSessionTarget(sessionId)
          }
        }
      }

      if (eventType === 'session.deleted') {
        const details = getSessionLifecycleDetails(event)
        const sessionId = details.sessionId
        if (sessionId) {
          sessionTargets.delete(sessionId)
          subagentSessions.delete(sessionId)
        }
      }

      if (eventType === 'message.updated') {
        const details = getMessageUpdatedDetails(event)
        const sessionId = details.sessionId
        const isSubagent = sessionId ? subagentSessions.get(sessionId) : undefined

        if (details.role === 'user' && isSubagent !== true) {
          await rememberSessionTarget(sessionId, true)
        }
      }

      if (eventType === 'session.idle') {
        const sessionId = getString(getEventProperties(event), 'sessionID')
        const session = await resolveSessionInfo(sessionId)
        if (session.isSubagent) {
          return
        }

        await notifyIfUnfocused(
          $,
          SOUNDS.success,
          `OpenCode: ${session.title}`,
          'Task completed!',
          getSessionTarget(sessionId),
        )
      }

      if (eventType === 'session.error') {
        const sessionId = getString(getEventProperties(event), 'sessionID')
        const session = await resolveSessionInfo(sessionId)
        if (session.isSubagent) {
          return
        }

        await notifyIfUnfocused(
          $,
          SOUNDS.error,
          `OpenCode: ${session.title}`,
          'An error occurred',
          getSessionTarget(sessionId),
        )
      }

      if (eventType === 'question.asked') {
        const details = getInputRequestDetails(event)
        const sessionId = details.sessionId
        const session = await resolveSessionInfo(sessionId)
        await notifyIfUnfocused(
          $,
          SOUNDS.error,
          `OpenCode: ${session.title}`,
          'Waiting for your answer',
          getSessionTarget(sessionId),
        )
      }

      if (eventType === 'permission.asked') {
        const details = getInputRequestDetails(event)
        const sessionId = details.sessionId
        const session = await resolveSessionInfo(sessionId)
        const message = getPermissionMessage(details.permission)
        await notifyIfUnfocused(
          $,
          SOUNDS.error,
          `OpenCode: ${session.title}`,
          message,
          getSessionTarget(sessionId),
        )
      }
    },
  }
}

export default NotificationPlugin
