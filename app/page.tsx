// =============================================
// app/page.tsx — Startseite mit neuem 2-Spalten-Layout
// Chat links · Insights/Render rechts (sticky)
// =============================================
import ChatHero from '@/components/ChatHero'
import HomeRenderHost from '@/components/HomeRenderHost'

export default function Page() {
  return (
    <div className="relative min-h-[100svh] bg-black text-white">
      {/* Subtle background glow */}
      <div className="pointer-events-none fixed inset-0">
        <div className="absolute -top-40 left-1/2 h-[480px] w-[480px] -translate-x-1/2 rounded-full bg-[#8B5CF6]/20 blur-[120px]" />
      </div>

      <main className="px-6 pt-20 md:px-10">
        {/* Headline */}
        <div className="mx-auto max-w-7xl mb-6">
          <h1 className="text-4xl md:text-5xl font-semibold tracking-tight leading-tight bg-gradient-to-r from-white via-white/90 to-[#8B5CF6] bg-clip-text text-transparent">
            See more. Stock smarter.
          </h1>
          <p className="mt-2 text-white/60">
            Kenny versteht deinen Kontext und rendert Insights direkt neben dem Chat.
          </p>
        </div>

        {/* Split layout: Chat (left) · Insights rail (right) */}
        <div className="mx-auto max-w-7xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Chat Pane */}
          <section className="lg:col-span-7 xl:col-span-8">
            <ChatHero />
          </section>

          {/* Insights Rail (sticky, scrollt unabhängig) */}
          <aside className="lg:col-span-5 xl:col-span-4">
            <div className="sticky top-24">
              <HomeRenderHost />
            </div>
          </aside>
        </div>

        {/* Spacer am Ende (angenehmes Scroll-Verhalten) */}
        <div className="h-16" />
      </main>
    </div>
  )
}
