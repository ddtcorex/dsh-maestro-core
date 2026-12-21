export interface NotifierOpts {
  send?: (msg: string) => Promise<void>
}

export async function notify(msg: string, opts: NotifierOpts = {}): Promise<void> {
  const send = opts.send ?? defaultSend
  try {
    await send(msg)
  } catch {
    // never block caller — restart/report must not fail due to notifier
  }
}

async function defaultSend(msg: string): Promise<void> {
  // Try env Telegram token (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID)
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (token && chatId) {
    try {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: msg, parse_mode: 'Markdown' }),
      })
      return
    } catch {
      // fall through to log
    }
  }
  // Fallback — log only, never throw
  console.log(`[supervisor notify] ${msg}`)
}
