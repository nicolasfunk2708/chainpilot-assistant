// =============================================
// app/api/assistant/route.ts – Streaming API
// Akzeptiert optional: persona (system prompt), context (Analyse-Kontext), sessionId
// Streamt die Antwort als Text (ohne SSE Frames) – einfacher Client-Parser
// =============================================
import { NextRequest } from 'next/server'

export const runtime = 'edge'

export async function POST(req: NextRequest) {
  try {
    const { messages = [], persona, context, sessionId } = await req.json()

    // Compose system messages
    const systemParts: string[] = []
    if (persona) systemParts.push(typeof persona === 'string' ? persona : String(persona))
    if (context) systemParts.push(`CONTEXT (session=${sessionId ?? 'anon'}):\n${context}`)

    const systemMessage = systemParts.length
      ? [{ role: 'system', content: systemParts.join('\n\n') }]
      : []

    const body = {
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: [...systemMessage, ...messages],
      temperature: 0.2,
      stream: true,
    }

    const apiKey = process.env.OPENAI_API_KEY
    if (!apiKey) return new Response('Missing OPENAI_API_KEY', { status: 500 })

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    })

    if (!res.ok || !res.body) {
      return new Response('Upstream error', { status: 502 })
    }

    // Stream plain text by extracting delta.content
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    const encoder = new TextEncoder()

    return new Response(
      new ReadableStream({
        async start(controller) {
          let buffer = ''
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })

            const lines = buffer.split('\n')
            buffer = lines.pop() || ''
            for (const line of lines) {
              const trimmed = line.trim()
              if (!trimmed.startsWith('data:')) continue
              const json = trimmed.slice(5).trim()
              if (json === '[DONE]') continue
              try {
                const obj = JSON.parse(json)
                const delta = obj.choices?.[0]?.delta?.content
                if (delta) controller.enqueue(encoder.encode(delta))
              } catch {}
            }
          }
          controller.close()
        },
      }),
      {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    )
  } catch (_err: any) { // fix: rename unused catch parameter for lint compliance
    return new Response('Bad request', { status: 400 })
  }
}
