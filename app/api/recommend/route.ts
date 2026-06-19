// app/api/recommend/route.ts
import { type NextRequest } from 'next/server'
import { runRecommendPipeline, type StreamEvent } from '@/lib/recommend'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const force = req.nextUrl.searchParams.get('force') === 'true'
  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      function emit(event: StreamEvent) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      }

      try {
        await runRecommendPipeline(emit, force)
      } catch (err) {
        emit({ type: 'error', message: String(err) })
      } finally {
        emit({ type: 'done' })
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  })
}
