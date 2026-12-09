import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { MobileNav } from './MobileNav'

export function AppLayout() {
  const [navOpen, setNavOpen] = useState(false)
  const { pathname } = useLocation()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  return (
    // No background here: the body carries the page, the mesh and the light,
    // which a fill on this wrapper would paint over.
    <div className="min-h-full">
      <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      <div className="lg:pl-64">
        <Topbar />
        {/* Room at the foot on a phone, so the bottom bar never hides the last row. */}
        <main className="mx-auto w-full max-w-350 px-4 pt-6 pb-[calc(6.5rem+env(safe-area-inset-bottom))] sm:px-6 lg:pb-8">
          <Outlet />
        </main>
      </div>
      <MobileNav onOpenMenu={() => setNavOpen(true)} />
    </div>
  )
}
