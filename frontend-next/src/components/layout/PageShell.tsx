import { useEffect, useRef } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Outlet, useLocation } from 'react-router-dom'
import { useUiStore } from '../../store/uiStore'
import { GlobalCommandMenu } from './GlobalCommandMenu'
import { Header } from './Header'
import { Sidebar } from './Sidebar'
import styles from './PageShell.module.css'

export function PageShell() {
  const location = useLocation()
  const sidebarOpen = useUiStore((state) => state.sidebarOpen)
  const toggleSidebar = useUiStore((state) => state.toggleSidebar)
  const reduceMotion = useReducedMotion()
  const lastPathRef = useRef(location.pathname)

  // Mobile drawer behaviour (<= 900px): close after any navigation, close on
  // Escape, and stop the page behind the drawer from scrolling.
  useEffect(() => {
    if (lastPathRef.current === location.pathname) return
    lastPathRef.current = location.pathname
    if (window.innerWidth <= 900 && useUiStore.getState().sidebarOpen) {
      toggleSidebar()
    }
  }, [location.pathname, toggleSidebar])

  useEffect(() => {
    const isDrawer = () => window.innerWidth <= 900
    if (!sidebarOpen || !isDrawer()) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isDrawer()) toggleSidebar()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [sidebarOpen, toggleSidebar])

  const pageContent = reduceMotion ? (
    <div key={location.pathname}>
      <Outlet />
    </div>
  ) : (
    <AnimatePresence mode="wait">
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.18, ease: 'easeOut' }}
      >
        <Outlet />
      </motion.div>
    </AnimatePresence>
  )

  return (
    <div className={`${styles.shell} ${sidebarOpen ? styles.sidebarExpanded : styles.sidebarCollapsed}`}>
      <Sidebar />
      <div className={styles.main}>
        <Header />
        <main className={styles.content}>
          {pageContent}
        </main>
      </div>
      {sidebarOpen ? (
        <button
          type="button"
          className={styles.backdrop}
          aria-label="Close sidebar"
          onClick={toggleSidebar}
        />
      ) : null}
      <GlobalCommandMenu />
    </div>
  )
}
