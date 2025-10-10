import { NextRequest, NextResponse } from 'next/server'
import { INTENT_SCHEMA, SYSTEM_STYLE_PROMPT } from '@/lib/agent/system-prompts'

export const runtime = 'nodejs'

type OpenAIResponse = {
  choices?: Array<{ message?: { content?: string } }>
}

const RETRY_DELAYS = [250, 500, 1000]

async function callOpenAI(prompt: string) {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) throw new Error('Missing OPENAI_API_KEY')
  const model = process.env.OPENAI_MODEL || 'gpt-5'

  const body = JSON.stringify({
    model,
    temperature: 0.2,
    max_tokens: 400,
    messages: [
      { role: 'system', content: SYSTEM_STYLE_PROMPT },
      {
        role: 'user',
        content: `Prompt:\n${prompt}\n\nReturn JSON with keys: intent, language, confidence, entities, answer.`,
      },
    ],
  })

  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt += 1) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body,
      })
      if (!res.ok) {
        const text = await res.text()
        throw new Error(`OpenAI ${res.status} ${text.slice(0, 200)}`)
      }
      const json = (await res.json()) as OpenAIResponse
      const content = json.choices?.[0]?.message?.content
      if (!content) throw new Error('Empty OpenAI response')
      return content
    } catch (error) {
      if (attempt >= RETRY_DELAYS.length) throw error
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS[attempt]))
    }
  }
  throw new Error('OpenAI call failed after retries')
}

function safeParse(content: string) {
  try {
    const start = content.indexOf('{')
    const end = content.lastIndexOf('}')
    if (start === -1 || end === -1) throw new Error('Missing JSON markers')
    const json = JSON.parse(content.slice(start, end + 1))
    if (!json.intent) json.intent = 'analyze'
    const validIntents = new Set(INTENT_SCHEMA.map((item) => item.name))
    if (!validIntents.has(json.intent)) json.intent = 'analyze'
    return json
  } catch (error) {
    throw new Error(`Failed to parse NLP JSON: ${(error as Error).message}`)
  }
}

export async function POST(req: NextRequest) {
  try {
    const { prompt } = await req.json()
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return NextResponse.json({ error: 'Invalid prompt' }, { status: 400 })
    }
    const content = await callOpenAI(prompt)
    const payload = safeParse(content)
    return NextResponse.json(payload)
  } catch (error: any) {
    return NextResponse.json({ error: error.message ?? 'NLP failure' }, { status: 500 })
  }
}
