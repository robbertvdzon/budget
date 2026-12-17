import { useEffect, useLayoutEffect, useState } from 'react'
import { api, session } from './api'
import { today } from './format'
import { keepPushFresh } from './push'
import { getState, load, refreshIfChanged, review, useStore } from './store'
import { Icon, landingPlace, showTxn, ToastHost, useOpenTxn, useRoute } from './ui'
import { CategoryDetail } from './screens/CategoryDetail'
import { Fixed } from './screens/Fixed'
import { Login } from './screens/Login'
import { More } from './screens/More'
import { Overview } from './screens/Overview'
import { Review } from './screens/Review'
import { Transactions } from './screens/Transactions'
import { TxnSheet } from './screens/TxnSheet'
import { Year } from './screens/Year'

type Phase = { name: 'starting' } | { name: 'login'; clientId: string; error?: string } | { name: 'app'; preview: boolean } | { name: 'down'; message: string }

/** Na de omweg via de server (zie Login) staat het sessietoken één keer in het adres. */
function tokenFromAddress(): { token?: string; failed?: boolean } {
  const hash = window.location.hash
  if (hash.startsWith('#login=')) {
    window.history.replaceState(window.history.state, '', '/#/')
    return { token: decodeURIComponent(hash.slice(7)) }
  }
  if (hash.startsWith('#loginfout')) {
    window.history.replaceState(window.history.state, '', '/#/')
    return { failed: true }
  }
  return {}
}

export function App() {
  const [phase, setPhase] = useState<Phase>({ name: 'starting' })

  const start = async () => {
    const fromAddress = tokenFromAddress()
    if (fromAddress.token) session.set(fromAddress.token)
    try {
      const config = await api<{ googleClientId: string; preview: boolean }>('/auth/config')
      session.onUnauthorized(() => setPhase({ name: 'login', clientId: config.googleClientId }))
      if (!config.preview && !session.token) {
        setPhase({ name: 'login', clientId: config.googleClientId, error: fromAddress.failed ? 'Inloggen mislukt. Heeft dit Google-account toegang?' : undefined })
        return
      }
      if (!config.preview) {
        // Elk bezoek verlengt de sessie, zodat de app op de telefoon ingelogd blijft.
        const refreshed = await api<{ token: string }>('/auth/refresh', {})
        if (refreshed.token) session.set(refreshed.token)
      }
      setPhase({ name: 'app', preview: config.preview })
      await load()
      keepPushFresh(getState().pushKey)
    } catch (error) {
      if (!session.token && phase.name === 'login') return
      setPhase((current) => (current.name === 'login' ? current : { name: 'down', message: error instanceof Error ? error.message : 'De app kon niet starten.' }))
    }
  }
  useEffect(() => {
    start()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (phase.name !== 'app') return
    const check = () => document.visibilityState === 'visible' && refreshIfChanged()
    const timer = window.setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [phase.name])

  if (phase.name === 'starting') return <Splash text="Budget wordt geladen…" />
  if (phase.name === 'down') return <Splash text={phase.message} retry={start} />
  if (phase.name === 'login') return <Login clientId={phase.clientId} initialError={phase.error} onDone={start} />
  return <Shell preview={phase.preview} retry={start} />
}

function Splash({ text, retry }: { text: string; retry?: () => void }) {
  return (
    <div className="login">
      <img src="/icon.svg" alt="" width="84" height="84" />
      <p className="muted">{text}</p>
      {retry && <button className="button button-primary" onClick={retry}>Opnieuw proberen</button>}
    </div>
  )
}

function Shell({ preview, retry }: { preview: boolean; retry: () => void }) {
  const s = useStore()
  const route = useRoute()
  const openTxn = useOpenTxn()
  const section = route.path[0] ?? ''
  const pathKey = route.path.join('/')

  // Na het tekenen van de nieuwe pagina: bovenaan beginnen, of bij teruggaan verder waar je was.
  useLayoutEffect(() => {
    const place = landingPlace()
    if (place !== null) window.scrollTo(0, place)
  }, [route])
  useEffect(() => {
    showTxn(null)
  }, [pathKey])

  if (s.status === 'loading') return <Splash text="Betalingen worden geladen…" />
  if (s.status === 'error') return <Splash text={s.error} retry={retry} />

  const month = route.query.get('m') ?? today().slice(0, 7)
  const open = review(s).open
  const tabs = [
    { href: '#/', icon: 'home', label: 'Overzicht', active: section === '' || section === 'categorie' },
    { href: '#/nakijken', icon: 'inbox', label: 'Indelen', active: section === 'nakijken', badge: open },
    { href: '#/betalingen', icon: 'list', label: 'Betalingen', active: section === 'betalingen' },
    { href: '#/vast', icon: 'repeat', label: 'Vaste lasten', active: section === 'vast' },
  ]
  // Onderin een telefoon passen vijf knoppen; de rest staat daar achter "Meer". Op een breed scherm is er plaats voor alles.
  // Het jaaroverzicht hoort bij de budgetten, maar heeft zijn eigen adres.
  const page = section === 'meer' ? route.path[1] ?? '' : section === 'jaar' ? 'jaar' : ''
  const underMore = section === 'meer' || section === 'jaar'
  const more = [
    { href: '#/meer/budgetten', icon: 'target', label: 'Budgetten', page: 'budgetten' },
    { href: '#/jaar', icon: 'calendar', label: 'Jaaroverzicht', page: 'jaar' },
    { href: '#/meer/categorieen', icon: 'tag', label: 'Categorieën', page: 'categorieen' },
    { href: '#/meer/regels', icon: 'rule', label: 'Regels', page: 'regels' },
    { href: '#/meer/meldingen', icon: 'bell', label: 'Meldingen', page: 'meldingen' },
    { href: '#/meer/rekeningen', icon: 'card', label: 'Rekeningen', page: 'rekeningen' },
  ]
  let screen
  if (section === 'nakijken') screen = <Review />
  else if (section === 'betalingen') screen = <Transactions route={route} />
  // Zonder maand in het adres toont de categorie de laatste twaalf maanden.
  else if (section === 'categorie') screen = <CategoryDetail key={route.path[1]} id={Number(route.path[1])} month={route.query.get('m') ?? ''} />
  else if (section === 'vast') screen = <Fixed />
  else if (section === 'jaar') screen = <Year year={route.query.get('j') ?? today().slice(0, 4)} />
  else if (section === 'meer') screen = <More page={route.path[1] ?? ''} sub={route.path[2] ?? ''} preview={preview} />
  else screen = <Overview month={month} />

  return (
    <div className="app">
      <nav className="nav" aria-label="Hoofdmenu">
        <div className="brand"><img src="/icon.svg" alt="" width="28" height="28" /> Budget</div>
        {tabs.map((tab) => (
          <a key={tab.href} href={tab.href} className={`nav-item${tab.active ? ' is-active' : ''}`} aria-current={tab.active ? 'page' : undefined}>
            <span className="nav-icon">
              <Icon name={tab.icon} size={22} />
              {!!tab.badge && <span className="nav-badge">{tab.badge > 99 ? '99+' : tab.badge}</span>}
            </span>
            <span>{tab.label}</span>
          </a>
        ))}
        <div className="nav-more">
          {more.map((item) => (
            <a key={item.href} href={item.href} className={`nav-item${page === item.page ? ' is-active' : ''}`} aria-current={page === item.page ? 'page' : undefined}>
              <span className="nav-icon"><Icon name={item.icon} size={22} /></span>
              <span>{item.label}</span>
            </a>
          ))}
        </div>
        <a href="#/meer" className={`nav-item nav-rest${underMore ? ' is-active' : ''}${page ? ' has-page' : ''}`} aria-current={section === 'meer' && !page ? 'page' : undefined}>
          <span className="nav-icon"><Icon name="more" size={22} /></span>
          <span className="nav-rest-phone">Meer</span>
          <span className="nav-rest-wide">Bank en account</span>
        </a>
      </nav>
      <main className="main">{screen}</main>
      {openTxn !== null && <TxnSheet key={openTxn} n={openTxn} />}
      <ToastHost />
    </div>
  )
}
