/* global process */
/**
 * Trellis Session Start Plugin
 *
 * Injects compact SessionStart context into the copy of the latest user
 * message that OpenCode sends to the model. Uses
 * `experimental.chat.messages.transform` so TUI / Web / SQLite history
 * stay untouched (issue #553).
 */

import { TrellisContext, debugLog, isTrellisSubagent } from "../lib/trellis-context.js"
import {
  MESSAGES_TRANSFORM_HOOK,
  platformInputFromMessages,
  prependEphemeralText,
  transcriptHasAssistantMessage,
} from "../lib/context-visibility.js"
import { buildSessionContext } from "../lib/session-utils.js"
import { memoryHook } from "../lib/memory-hook.js"

const FIRST_REPLY_NOTICE_RE = /<first-reply-notice>[\s\S]*?<\/first-reply-notice>\s*/g

function stripFirstReplyNotice(context) {
  return context.replace(FIRST_REPLY_NOTICE_RE, "")
}

// OpenCode 1.2.x expects plugins to be factory functions (see inject-subagent-context.js comment).
export default async ({ directory }) => {
  const ctx = new TrellisContext(directory)
  debugLog("session", "Plugin loaded, directory:", directory)

  return {
    event: async ({ event }) => {
      if (process.env.TRELLIS_READ_ONLY === "1" || process.env.TRELLIS_HOOKS === "0" || process.env.TRELLIS_DISABLE_HOOKS === "1" ||
          process.env.OPENCODE_NON_INTERACTIVE === "1") return
      const sessionId = event?.properties?.sessionID
      if (event?.type === "session.idle" && typeof sessionId === "string") {
        memoryHook("opencode", directory, "Stop", sessionId)
      }
    },
    [MESSAGES_TRANSFORM_HOOK]: async (_input, output) => {
      try {
        const messages = output?.messages
        const platformInput = platformInputFromMessages(messages)
        const agent = platformInput?.agent || "unknown"
        debugLog("session", "messages.transform called, agent:", agent)

        if (isTrellisSubagent(platformInput)) {
          debugLog("session", "Skipping trellis subagent turn:", agent)
          return
        }

        if (process.env.TRELLIS_READ_ONLY === "1" || process.env.TRELLIS_HOOKS === "0" || process.env.TRELLIS_DISABLE_HOOKS === "1") {
          debugLog("session", "Skipping - TRELLIS_HOOKS disabled")
          return
        }

        if (process.env.OPENCODE_NON_INTERACTIVE === "1") {
          debugLog("session", "Skipping - non-interactive mode")
          return
        }

        let context = buildSessionContext(ctx, platformInput)
        if (transcriptHasAssistantMessage(messages)) {
          context = stripFirstReplyNotice(context)
        } else {
          const memory = memoryHook("opencode", directory, "SessionStart")
          if (memory) context = `${context}\n\n${memory}`
        }
        debugLog("session", "Built context, length:", context.length)
        prependEphemeralText(messages, context)
      } catch (error) {
        debugLog("session", "Error in messages.transform:", error.message, error.stack)
      }
    },
  }
}
