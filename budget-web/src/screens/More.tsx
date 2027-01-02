import { useEffect, useMemo, useRef, useState } from 'react'
import { api, session } from '../api'
import {
  accountName, active, byMerchant, categoryMap, deleteRule, describeRule, importCards, isCard,
  ruleMatches, saveRule, saveSettings, showToast, syncNow, updateAccount, useStore,
  type CardImport, type Category, type Rule, type RuleDraft, type State,
} from '../store'
import { ago, count, euroExact, monthName, parseEuro, plural } from '../format'
import { disablePush, enablePush, pushStatus, testPush, type PushStatus } from '../push'
import { CategoryBadge, CategoryPicker, Empty, go, Icon, PageHeader, Sheet } from '../ui'
import { CategoryEditor } from './CategoryEditor'
import { TxnRow } from './TxnRow'
import { SavingsPage } from './Saving'
import { PrintPage } from './Print'
import { AnalysisPage } from './Analysis'
import { PlacesPage } from './Places'
import { PlanPage } from './Plan'
import { MailPage } from './MonthlyMail'
import { InvestmentsPage, ReportUpload } from './Investments'

export function More({ page, preview }: { page: string; preview: boolean }) {
  const s = useStore()
  switch (page) {
    case 'geld': return <PlacesPage s={s} />
    case 'vooruitblik': return <PlanPage s={s} />
    case 'beleggingen': return <InvestmentsPage />
    case 'maandmail': return <MailPage s={s} />
    case 'regels': return <Rules s={s} />
    case 'meldingen': return <Alerts s={s} />
    case 'rekeningen': return <Accounts s={s} />
    case 'bezuinigen': return <SavingsPage />
    case 'printen': return <PrintPage />
    case 'analyse': return <AnalysisPage />
    default: return <Menu s={s} preview={preview} />
  }
}

function Menu({ s, preview }: { s: State; preview: boolean }) {
  const items = [
    { href: '#/meer/geld', icon: 'wallet', title: 'Ons geld', sub: 'Wat er op alle rekeningen en beleggingen staat' },
    { href: '#/meer/vooruitblik', icon: 'calendar', title: 'Vooruitblik', sub: 'Hoe je geld er het komende jaar voor staat' },
    { href: '#/meer/beleggingen', icon: 'chart', title: 'Beleggingen en pensioen', sub: 'Waarde, inleg en rendement per kwartaal' },
    { href: '#/meer/maandmail', icon: 'mail', title: 'Maandmail', sub: 'Elke maand een overzicht per mail' },
    { href: '#/meer/regels', icon: 'rule', title: 'Regels', sub: s.rules.length ? `${plural(s.rules.length, 'regel', 'regels')} delen betalingen automatisch in` : 'Ontstaan vanzelf bij het indelen' },
    { href: '#/meer/meldingen', icon: 'bell', title: 'Meldingen', sub: 'Bericht als een budget (bijna) op is' },
    { href: '#/meer/analyse', icon: 'sparkle', title: 'Analyse van het geheel', sub: 'AI kijkt naar alle inkomsten en uitgaven samen' },
    { href: '#/meer/bezuinigen', icon: 'scissors', title: 'Bezuinigen', sub: s.posts.some((p) => p.saveCheck) ? `${plural(s.posts.filter((p) => p.saveCheck).length, 'post', 'posten')} om uit te zoeken` : 'Posten waarop je wilt besparen' },
    { href: '#/meer/printen', icon: 'print', title: 'Printen', sub: 'Overzichten per categorie op papier of als pdf' },
    { href: '#/meer/rekeningen', icon: 'card', title: 'Rekeningen', sub: `${s.accounts.filter((a) => a.included).length} van ${s.accounts.length} tellen mee · creditcardafschrift inlezen` },
  ]
  return (
    <div className="page">
      {/* Op een breed scherm staan de onderdelen al in het menu; dan blijft hier alleen de bank en het account over. */}
      <header className="page-header">
        <button className="icon-button phone-only" onClick={() => go('#/')} aria-label="Naar het overzicht"><Icon name="left" /></button>
        <h1><span className="phone-only">Meer</span><span className="wide-only">Bank en account</span></h1>
      </header>
      <div className="card list phone-only">
        {items.map((item) => (
          <a key={item.href} className="row row-button" href={item.href}>
            <span className="menu-icon"><Icon name={item.icon} /></span>
            <span className="row-main">
              <span className="row-title">{item.title}</span>
              <span className="row-sub">{item.sub}</span>
            </span>
            <Icon name="right" size={18} />
          </a>
        ))}
      </div>

      <h2 className="section-title">Bankgegevens</h2>
      <div className="card list">
        <div className="row row-wrap">
          <span className="row-main">
            <span className="row-title wrap">{s.demo ? 'Voorbeeldgegevens' : 'Rechtstreeks bij de bank'}</span>
            <span className="row-sub">
              {s.demo ? 'Er is geen koppeling met de bank ingesteld; je ziet verzonnen betalingen.'
                : <>Laatst opgehaald {ago(s.lastSync)}. Gaat vanzelf vier keer per dag; toestemming van de bank staat bij <a className="link" href="#/meer/rekeningen">Rekeningen</a>.</>}
            </span>
          </span>
          <button className="button" disabled={s.busy > 0} onClick={() => syncNow()}><Icon name="sync" size={16} /> Nu ophalen</button>
        </div>
      </div>

      <h2 className="section-title">Account</h2>
      <div className="card list">
        <div className="row row-wrap">
          <span className="row-main">
            <span className="row-title wrap">{preview ? 'Proefmodus (zonder inloggen)' : s.user}</span>
            <span className="row-sub">Iedereen die mag inloggen ziet hetzelfde huishoudboekje.</span>
          </span>
          {!preview && (
            <button className="button" onClick={() => {
              session.set('')
              window.location.reload()
            }}>
              Uitloggen
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- regels

function Rules({ s }: { s: State }) {
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Rule | 'new' | null>(null)
  const categories = categoryMap(s)
  const counts = useMemo(() => {
    const map = new Map<number, number>()
    for (const t of s.txns) if (t.rule !== null) map.set(t.rule, (map.get(t.rule) ?? 0) + 1)
    return map
  }, [s.rev])
  // Regels zijn maar één van de manieren waarop een betaling zijn categorie krijgt; het meeste herkent de app zelf.
  const sources = useMemo(() => {
    const totals = { M: 0, R: 0, I: 0, S: 0, N: 0 }
    const all = active(s)
    for (const t of all) totals[t.src]++
    return { ...totals, all: all.length }
  }, [s.rev])
  const how = [
    { n: sources.S, title: 'Door de app herkend', href: '#/nakijken',
      text: 'Bekende winkels, energiebedrijven, verzekeraars, de Belastingdienst en wat Robberts assistent al wist. Daar is geen regel voor nodig. Nalopen kan bij Indelen › Controleren.' },
    { n: sources.R, title: 'Door jouw regels', text: 'De regels hieronder. Die gaan altijd voor op wat de app zelf denkt.' },
    { n: sources.I, title: 'Tussen eigen rekeningen', text: 'Overboekingen tussen jullie eigen rekeningen; die tellen niet mee.' },
    { n: sources.M, title: 'Zelf per betaling gekozen', text: 'Eén betaling die je los een categorie hebt gegeven.' },
    { n: sources.N, title: 'Nog onbekend', href: '#/nakijken',
      text: 'Die deel je in bij Indelen. Kies je daar een categorie voor een tegenpartij, dan komt er vanzelf een regel bij.' },
  ]
  const needle = query.trim().toLowerCase()
  const list = s.rules.map((rule) => ({ rule, text: describeRule(s, rule), category: categories.get(rule.categoryId) }))
    .filter((x) => !needle || x.text.toLowerCase().includes(needle) || x.category?.name.toLowerCase().includes(needle))
    .sort((a, b) => a.text.localeCompare(b.text, 'nl'))
  return (
    <div className="page">
      <PageHeader title="Regels" backTo="#/meer">
        <button className="button button-primary" onClick={() => setEditing('new')}><Icon name="plus" size={16} /> Nieuw</button>
      </PageHeader>
      <p className="muted">
        De meeste betalingen herkent de app zelf; een regel is alleen nodig waar hij het niet weet of waar jij het anders wilt.
        Een regel deelt bestaande en nieuwe betalingen automatisch in.
      </p>
      <section>
        <h2 className="section-title">Zo zijn je {count(sources.all)} betalingen ingedeeld</h2>
        <div className="card list">
          {how.map((item) => {
            const body = (
              <>
                <span className="row-main">
                  <span className="row-title wrap">{item.title}</span>
                  <span className="row-sub full">{item.text}</span>
                </span>
                <span className="txn-value">{count(item.n)}</span>
                {item.href && <Icon name="right" size={18} />}
              </>
            )
            return item.href
              ? <a key={item.title} className="row row-button" href={item.href}>{body}</a>
              : <div key={item.title} className="row">{body}</div>
          })}
        </div>
      </section>
      <h2 className="section-title">Jouw regels</h2>
      <p className="muted small">
        Passen er meerdere regels op een betaling, dan wint de regel met de meeste voorwaarden; een eigen keuze voor één betaling gaat altijd voor.
      </p>
      {s.rules.length === 0 ? (
        <Empty icon="🪄" title="Nog geen regels">Ze ontstaan vanzelf als je bij Indelen een tegenpartij indeelt.</Empty>
      ) : (
        <>
          <div className="search">
            <Icon name="search" size={18} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Zoek een regel" aria-label="Zoek een regel" />
          </div>
          <div className="card list">
            {list.map(({ rule, text, category }) => (
              <button key={rule.id} className="row row-button" onClick={() => setEditing(rule)}>
                <CategoryBadge category={category} />
                <span className="row-main">
                  <span className="row-title wrap">{text}</span>
                  <span className="row-sub">→ {category?.name ?? 'verwijderde categorie'} · {plural(counts.get(rule.id) ?? 0, 'betaling', 'betalingen')}</span>
                </span>
                <Icon name="right" size={18} />
              </button>
            ))}
          </div>
          {list.length === 0 && <p className="muted center">Geen regel gevonden met “{query}”.</p>}
        </>
      )}
      {editing && <RuleEditor s={s} rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

const merchantKeyOf = (name: string) => name.toUpperCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

function RuleEditor({ s, rule, onClose }: { s: State; rule: Rule | null; onClose: () => void }) {
  const merchants = useMemo(() => [...byMerchant(s)].map(([key, list]) => ({ key, name: list[0].name })).sort((a, b) => a.name.localeCompare(b.name, 'nl')), [s.rev])
  const [categoryId, setCategoryId] = useState<number | null>(rule?.categoryId ?? null)
  const [merchant, setMerchant] = useState(rule?.merchantKey ? merchants.find((m) => m.key === rule.merchantKey)?.name ?? rule.merchantKey : '')
  const [contains, setContains] = useState(rule?.contains ?? '')
  const [direction, setDirection] = useState<'' | 'AF' | 'BIJ'>(rule?.direction ?? '')
  const [account, setAccount] = useState(rule?.account ?? '')
  const [min, setMin] = useState(rule?.amountMin != null ? String(rule.amountMin).replace('.', ',') : '')
  const [max, setMax] = useState(rule?.amountMax != null ? String(rule.amountMax).replace('.', ',') : '')
  const [picking, setPicking] = useState(false)
  const category = categoryId !== null ? categoryMap(s).get(categoryId) : undefined
  const known = merchants.find((m) => m.name.toLowerCase() === merchant.trim().toLowerCase())
  // Een regel die al bestaat mag zijn tegenpartij houden, ook als die nu geen betalingen heeft.
  const key = merchant.trim() ? known?.key ?? (rule?.merchantKey && merchant === rule.merchantKey ? rule.merchantKey : merchantKeyOf(merchant)) : ''
  const unknown = merchant.trim() !== '' && !known && !(rule?.merchantKey && key === rule.merchantKey)
  const draft: RuleDraft = { id: rule?.id, categoryId: categoryId ?? 0, merchantKey: key, contains: contains.trim(), direction, amountMin: parseEuro(min), amountMax: parseEuro(max), account }
  const hasText = contains.replace(/\s/g, '').length >= 3
  // Zonder tegenpartij en zonder tekst geldt de regel voor een hele rekening.
  const wholeAccount = account !== '' && key === '' && contains.trim() === ''
  const valid = categoryId !== null && !unknown && (key !== '' || hasText || wholeAccount)
  const matches = useMemo(() => (key || hasText || wholeAccount
    // Een regel voor een hele rekening laat overboekingen tussen eigen rekeningen met rust.
    ? active(s).filter((t) => ruleMatches(draft, t, s.mixed) && !(wholeAccount && t.src === 'I')) : []),
  [s.rev, key, contains, direction, min, max, account])

  if (picking) {
    return <CategoryPicker title="Categorie voor deze regel" current={categoryId} onClose={() => setPicking(false)} onPick={(c) => {
      setCategoryId(c.id)
      setPicking(false)
    }} />
  }
  return (
    <Sheet title={rule ? 'Regel aanpassen' : 'Nieuwe regel'} onClose={onClose} wide>
      <label className="field">
        <span>Tegenpartij</span>
        <input list="merchants" value={merchant} onChange={(event) => setMerchant(event.target.value)} placeholder="Alle tegenpartijen" />
        <datalist id="merchants">{merchants.map((m) => <option key={m.key} value={m.name} />)}</datalist>
        {unknown && (
          <span className="field-hint">
            Geen tegenpartij met precies deze naam. Kies er een uit de lijst, of laat dit veld leeg en typ het woord hieronder: dat zoekt ook in de naam.
          </span>
        )}
      </label>
      <label className="field">
        <span>Tekst in naam of omschrijving (mag leeg)</span>
        <input value={contains} onChange={(event) => setContains(event.target.value)} placeholder="bijvoorbeeld een kenteken, polisnummer of woord" />
      </label>
      <div className="field">
        <span>Soort betaling</span>
        <div className="segmented">
          <button className={direction === '' ? 'is-active' : ''} onClick={() => setDirection('')}>Alles</button>
          <button className={direction === 'AF' ? 'is-active' : ''} onClick={() => setDirection('AF')}>Alleen af</button>
          <button className={direction === 'BIJ' ? 'is-active' : ''} onClick={() => setDirection('BIJ')}>Alleen bij</button>
        </div>
      </div>
      <label className="field">
        <span>Rekening</span>
        <select className="select" value={account} onChange={(event) => setAccount(event.target.value)}>
          <option value="">Alle rekeningen</option>
          {s.accounts.map((a) => <option key={a.id} value={a.id}>{accountName(s, a.id)}</option>)}
        </select>
        {wholeAccount && (
          <span className="field-help">
            Zonder tegenpartij en tekst geldt de regel voor alles op deze rekening. Regels die wel een tegenpartij of tekst noemen gaan voor,
            en overboekingen tussen eigen rekeningen blijven wat ze zijn.
          </span>
        )}
      </label>
      <div className="field-row">
        <label className="field"><span>Bedrag vanaf</span><span className="money-input"><span aria-hidden="true">€</span><input inputMode="decimal" value={min} onChange={(event) => setMin(event.target.value)} placeholder="–" /></span></label>
        <label className="field"><span>tot en met</span><span className="money-input"><span aria-hidden="true">€</span><input inputMode="decimal" value={max} onChange={(event) => setMax(event.target.value)} placeholder="–" /></span></label>
      </div>
      <button className="row row-button field-button" onClick={() => setPicking(true)}>
        <CategoryBadge category={category} />
        <span className="row-main">
          <span className="row-sub">Wordt ingedeeld als</span>
          <span className="row-title">{category?.name ?? 'Kies een categorie'}</span>
        </span>
        <Icon name="right" size={18} />
      </button>

      <h3 className="picker-title">Voorbeeld: {plural(matches.length, 'betaling past', 'betalingen passen')} hierbij</h3>
      {matches.length > 0 && (
        <div className="list preview-list">
          {matches.slice(0, 5).map((t) => <TxnRow key={t.n} s={s} t={t} showCategory={false} />)}
          {matches.length > 5 && <p className="muted small center">… en nog {matches.length - 5} (samen {euroExact(matches.reduce((sum, t) => sum + t.cents, 0))})</p>}
        </div>
      )}
      <div className="button-row">
        {rule && (
          <button className="button button-danger" onClick={async () => {
            if (await deleteRule(rule.id)) onClose()
          }}>
            <Icon name="trash" size={16} /> Verwijderen
          </button>
        )}
        <button className="button button-primary" disabled={!valid} onClick={async () => {
          if (await saveRule(draft)) onClose()
        }}>
          Opslaan
        </button>
      </div>
    </Sheet>
  )
}

// ---------------------------------------------------------------- meldingen

function Alerts({ s }: { s: State }) {
  const [status, setStatus] = useState<PushStatus | 'checking'>('checking')
  const [working, setWorking] = useState(false)
  useEffect(() => {
    pushStatus().then(setStatus)
  }, [])
  const run = async (action: () => Promise<PushStatus>) => {
    setWorking(true)
    try {
      setStatus(await action())
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Dat lukte niet.', { error: true })
    } finally {
      setWorking(false)
    }
  }
  const text: Record<string, string> = {
    checking: 'Even kijken…',
    on: 'Dit toestel krijgt een bericht als een budget bijna op is of overschreden wordt.',
    off: 'Dit toestel krijgt nu geen berichten.',
    denied: 'Meldingen zijn voor deze app geblokkeerd. Zet ze aan bij de instellingen van je telefoon of browser en kom dan hier terug.',
    install: 'Op een iPhone werken meldingen pas als de app op je beginscherm staat: open deze pagina in Safari, tik op Deel en kies “Zet op beginscherm”. Open de app daarna vanaf het beginscherm en kom hier terug.',
    unsupported: 'Deze browser ondersteunt geen pushberichten. Gebruik Chrome (Android) of zet de app op het beginscherm (iPhone).',
  }
  return (
    <div className="page">
      <PageHeader title="Meldingen" backTo="#/meer" />
      <div className="card list">
        <div className="row">
          <span className="menu-icon"><Icon name="bell" /></span>
          <span className="row-main">
            <span className="row-title wrap">Meldingen op dit toestel {status === 'on' ? 'staan aan' : status === 'checking' ? '' : 'staan uit'}</span>
            <span className="row-sub full">{text[status]}</span>
          </span>
        </div>
        {(status === 'off' || status === 'on') && (
          <div className="row button-row">
            {status === 'off' && <button className="button button-primary" disabled={working} onClick={() => run(() => enablePush(s.pushKey))}>Meldingen aanzetten</button>}
            {status === 'on' && (
              <>
                <button className="button" disabled={working} onClick={async () => {
                  setWorking(true)
                  try {
                    showToast((await testPush()) ? 'Proefbericht verstuurd. Het komt binnen een paar tellen binnen.' : 'Het proefbericht kon niet worden afgeleverd.')
                  } catch (error) {
                    showToast(error instanceof Error ? error.message : 'Dat lukte niet.', { error: true })
                  } finally {
                    setWorking(false)
                  }
                }}>
                  Stuur een proefbericht
                </button>
                <button className="button" disabled={working} onClick={() => run(disablePush)}>Uitzetten</button>
              </>
            )}
          </div>
        )}
      </div>
      <p className="muted small">Ieder zet meldingen op de eigen telefoon aan. De instellingen hieronder gelden voor jullie allebei.</p>

      <h2 className="section-title">Wanneer</h2>
      <div className="card list">
        <div className="row">
          <span className="row-main">
            <span className="row-title wrap">Waarschuw als een budget bijna op is</span>
            <span className="row-sub">Bij dit deel van het budget krijg je een eerste bericht.</span>
          </span>
        </div>
        <div className="row">
          <div className="segmented segmented-wide">
            {[0, 50, 75, 80, 90].map((value) => (
              <button key={value} className={s.settings.warnAt === value ? 'is-active' : ''} onClick={() => saveSettings({ warnAt: value })}>{value === 0 ? 'Uit' : `${value}%`}</button>
            ))}
          </div>
        </div>
        <label className="row switch-row">
          <span className="row-main">
            <span className="row-title wrap">Bericht als een budget is overschreden</span>
            <span className="row-sub">Per categorie één keer per maand, en één keer voor het totaal.</span>
          </span>
          <input type="checkbox" className="switch" checked={s.settings.notifyOver} onChange={(event) => saveSettings({ notifyOver: event.target.checked })} />
        </label>
        <label className="row switch-row">
          <span className="row-main">
            <span className="row-title wrap">Bericht bij onbekende betalingen</span>
            <span className="row-sub full">Als de app vijf of meer recente betalingen niet kan indelen, hooguit eens per drie dagen.</span>
          </span>
          <input type="checkbox" className="switch" checked={s.settings.notifyReview} onChange={(event) => saveSettings({ notifyReview: event.target.checked })} />
        </label>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- rekeningen

function Accounts({ s }: { s: State }) {
  return (
    <div className="page">
      <PageHeader title="Rekeningen" backTo="#/meer" />
      <p className="muted">
        Kies welke rekeningen bij het huishouden horen. Een rekening die niet meetelt (bijvoorbeeld een zakelijke) blijft buiten alle
        overzichten; geld dat daarvandaan komt telt dan als inkomen.
      </p>
      <div className="card list">
        {s.accounts.map((account) => <AccountRow key={account.id} s={s} account={account} count={s.txns.filter((t) => t.acc === account.id).length} />)}
      </div>
      <BankLink />
      <CardStatements s={s} />
      <ReportUpload />
    </div>
  )
}

interface BankAccountLink { iban: string; name: string; validUntil: string; bank?: string }
interface BankStatus { direct: boolean; fetchedAt: string | null; warnings: string[]; accounts: BankAccountLink[]; banks?: { key: string; name: string }[] }
const ABN = { key: 'ABN_AMRO', name: 'ABN AMRO' }

/**
 * De koppeling met de banken: de app haalt zelf vier keer per dag op. Elke paar maanden moet je bij
 * elke bank opnieuw toestemming geven; dat begint hier, net als het koppelen van een andere bank.
 */
function BankLink() {
  const [status, setStatus] = useState<BankStatus | null>(null)
  const [error, setError] = useState('')
  const [working, setWorking] = useState('')
  const outcome = new URLSearchParams(location.hash.split('?')[1] ?? '').get('bank')
  useEffect(() => { api<BankStatus>('/bank/status').then(setStatus, () => setStatus(null)) }, [])
  if (!status?.direct) return null
  const connect = async (bank: string) => {
    setWorking(bank)
    setError('')
    try {
      const { url } = await api<{ url: string }>('/bank/connect', { bank })
      location.assign(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Dat lukte niet.')
      setWorking('')
    }
  }
  const dateOf = (iso: string) => new Date(iso).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })
  const banks = (status.banks ?? [ABN]).map((bank) => ({ ...bank, accounts: status.accounts.filter((a) => (a.bank ?? ABN.key) === bank.key) }))
  const linked = banks.filter((bank) => bank.accounts.length > 0)
  const others = banks.filter((bank) => bank.accounts.length === 0)
  return (
    <section>
      <h2 className="section-title">Bankkoppeling</h2>
      <div className="card stack">
        {outcome === 'gekoppeld' && <p className="small">Toestemming opgeslagen. De betalingen worden nu opgehaald.</p>}
        {outcome === 'mislukt' && <p className="small error">De toestemming is niet gelukt of afgebroken. Probeer het opnieuw.</p>}
        <p className="muted small">
          De app haalt de betalingen zelf bij de bank op, vier keer per dag, en kan alleen lezen.
          {status.fetchedAt ? ` Laatst opgehaald ${ago(status.fetchedAt)}.` : ' Nog niet opgehaald.'}
        </p>
        {status.warnings.length > 0 && <p className="small error">Laatste keer ging niet alles goed: {status.warnings.join('; ')}</p>}
        {linked.map((bank) => {
          const until = bank.accounts.map((a) => a.validUntil).sort()[0]!
          const daysLeft = Math.floor((new Date(until).getTime() - Date.now()) / 86_400_000)
          return (
            <div key={bank.key} className="stack">
              <strong>{bank.name}</strong>
              <ul className="import-results">
                {bank.accounts.map((a, i) => <li key={a.iban + i}>{a.name}{a.iban && ` · …${a.iban.slice(-4)}`} · toestemming tot {dateOf(a.validUntil)}</li>)}
              </ul>
              {daysLeft < 0 && <p className="small error">De toestemming is verlopen. Vernieuw hem om weer betalingen op te halen.</p>}
              {daysLeft >= 0 && daysLeft < 14 && <p className="small error">De toestemming verloopt over {plural(daysLeft, 'dag', 'dagen')}. Vernieuw hem op tijd.</p>}
              <div className="button-row button-row-left">
                <button className="button" disabled={working !== ''} onClick={() => void connect(bank.key)}>
                  {working === bank.key ? 'Even geduld…' : 'Vernieuwen of rekening toevoegen'}
                </button>
              </div>
            </div>
          )
        })}
        {others.length > 0 && (
          <div className="stack">
            <strong>{linked.length > 0 ? 'Andere bank koppelen' : 'Kies je bank'}</strong>
            <p className="muted small">Je logt in bij de bank zelf en kiest daar welke rekeningen de app mag lezen.</p>
            <div className="button-row button-row-left">
              {others.map((bank) => (
                <button key={bank.key} className="button" disabled={working !== ''} onClick={() => void connect(bank.key)}>
                  {working === bank.key ? 'Even geduld…' : bank.name}
                </button>
              ))}
            </div>
          </div>
        )}
        {error && <p className="small error">{error}</p>}
      </div>
    </section>
  )
}

/**
 * Creditcardafschriften inlezen. De bank geeft alleen de afrekening per maand door; de losse
 * aankopen staan op het afschrift dat je zelf bij de kaartmaatschappij downloadt.
 */
function CardStatements({ s }: { s: State }) {
  const input = useRef<HTMLInputElement>(null)
  const [working, setWorking] = useState(0)
  const [results, setResults] = useState<CardImport[]>([])
  const read = async (files: File[]) => {
    if (files.length === 0) return
    setResults([])
    setWorking(files.length)
    await importCards(files, setResults)
    setWorking(0)
  }
  const statements = [...s.cardStatements].sort((a, b) => b.date.localeCompare(a.date))
  const dateOf = (date: string) => `${Number(date.slice(8, 10))} ${monthName(date.slice(0, 7))}`
  return (
    <section>
      <h2 className="section-title">Creditcard</h2>
      <div className="card stack">
        <p className="muted small">
          De bank geeft van een creditcard alleen de afrekening per maand door, niet de losse aankopen. Download daarom het afschrift
          als pdf bij ICS en lees het hier in: dan staat elke aankoop bij Betalingen en valt hij in zijn eigen categorie. De afrekening
          van dat afschrift op je bankrekening telt dan niet meer mee, anders zou alles dubbel tellen.
        </p>
        <p className="small">
          <a className="link" href="https://www.icscards.nl/abnamro/login/login" target="_blank" rel="noopener noreferrer">Inloggen bij ICS (ABN AMRO Credit Card) ↗</a>
          <br /><span className="muted">Daar staat bij elke maand rechts een downloadpijltje voor het afschrift.</span>
        </p>
        <input ref={input} type="file" accept="application/pdf,.pdf" multiple hidden
          onChange={(event) => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ''
            void read(files)
          }} />
        <div className="button-row button-row-left">
          <button className="button button-primary" disabled={working > 0 || s.busy > 0} onClick={() => input.current?.click()}>
            {working > 0 ? `Bezig met inlezen (${results.length + 1} van ${working})…` : 'Afschriften kiezen'}
          </button>
        </div>
        {results.length > 0 && (
          <ul className="import-results">
            {results.map((r, index) => (
              <li key={index} className={r.ok ? '' : 'state-over'}>
                <Icon name={r.ok ? 'check' : 'warn'} size={15} />
                <span><strong>{r.file}</strong>{r.date && ` (afschrift van ${dateOf(r.date)})`}: {r.message}</span>
              </li>
            ))}
          </ul>
        )}
        {working === 0 && results.some((r) => r.added > 0) && (
          <p className="small">
            <a className="link" href="#/nakijken">Kijk bij Indelen</a> wat de app nog niet herkende; wat hij wel herkende staat al in de goede categorie.
          </p>
        )}
        {statements.length > 0 && (
          <p className="muted small">
            Al ingelezen: {statements.slice(0, 6).map((st) => `${dateOf(st.date)} (${plural(st.lines, 'regel', 'regels')})`).join(', ')}
            {statements.length > 6 && ` en ${plural(statements.length - 6, 'eerder afschrift', 'eerdere afschriften')}`}.
            Hetzelfde afschrift nog eens inlezen voegt niets dubbel toe.
          </p>
        )}
        <p className="muted small">Alleen afschriften van ICS (International Card Services), kies er gerust meer tegelijk.</p>
      </div>
    </section>
  )
}

function AccountRow({ s, account, count }: { s: State; account: State['accounts'][number]; count: number }) {
  const [label, setLabel] = useState(account.label)
  const [picking, setPicking] = useState(false)
  const [creating, setCreating] = useState(false)
  useEffect(() => setLabel(account.label), [account.label])
  // De regel "alles wat op deze rekening binnenkomt", als die er is; bijvoorbeeld de omzet op een zakelijke rekening.
  const incomeRule = s.rules.find((r) => r.account === account.id && !r.merchantKey && !r.contains && r.direction === 'BIJ' && r.amountMin == null && r.amountMax == null)
  const incomeCategory = incomeRule ? categoryMap(s).get(incomeRule.categoryId) : undefined
  const name = accountName(s, account.id)
  const choose = async (c: Category) => {
    const draft: RuleDraft = { id: incomeRule?.id, categoryId: c.id, merchantKey: '', contains: '', direction: 'BIJ', amountMin: null, amountMax: null, account: account.id }
    if (await saveRule(draft, `Alles wat binnenkomt op ${name} → ${c.icon} ${c.name}.`)) {
      setPicking(false)
      setCreating(false)
    }
  }
  const sheet = creating ? <CategoryEditor s={s} category={null} initialKind="INCOME" onSaved={choose} onClose={() => setCreating(false)} />
    : picking ? (
      <CategoryPicker title={`Wat binnenkomt op ${name}`} incoming current={incomeRule?.categoryId ?? null}
        subtitle={<>
          Alles wat op deze rekening binnenkomt krijgt de categorie die je kiest, bijvoorbeeld de omzet van een eigen bedrijf.
          Overboekingen vanaf jullie eigen rekeningen blijven buiten beeld, en een regel voor een bepaalde tegenpartij gaat voor.
        </>}
        footer={<>
          <button className="button" onClick={() => setCreating(true)}><Icon name="plus" size={16} /> Nieuwe categorie</button>
          {incomeRule && (
            <button className="button" onClick={async () => {
              if (await deleteRule(incomeRule.id)) setPicking(false)
            }}>
              Geen vaste categorie
            </button>
          )}
        </>}
        onPick={choose} onClose={() => setPicking(false)} />
    ) : null
  return (
    <div className="row account-row">
      <span className="row-main">
        <input className="inline-input account-name" value={label} placeholder="Eigen naam, bijv. Gezamenlijk" aria-label="Eigen naam voor deze rekening"
          onChange={(event) => setLabel(event.target.value)}
          onBlur={() => label !== account.label && updateAccount(account.id, label, account.included)}
          onKeyDown={(event) => event.key === 'Enter' && (event.target as HTMLInputElement).blur()} />
        {account.name && <span className="row-sub">{account.name}</span>}
        <span className="row-sub">{account.iban ? `${account.iban.replace(/(.{4})/g, '$1 ').trim()} · ` : ''}{plural(count, 'betaling', 'betalingen')}</span>
        {account.balance !== null && <span className="row-sub">Saldo {euroExact(Math.round(account.balance * 100))}</span>}
        {account.included && !isCard(account.id) && (
          <button className="link account-income" onClick={() => setPicking(true)}>
            {incomeCategory ? `Alles wat binnenkomt → ${incomeCategory.icon} ${incomeCategory.name}` : 'Geef alles wat hier binnenkomt één categorie'}
          </button>
        )}
      </span>
      <label className="switch-label">
        <span className="small muted">{account.included ? 'Telt mee' : 'Telt niet mee'}</span>
        <input type="checkbox" className="switch" checked={account.included} onChange={(event) => updateAccount(account.id, label, event.target.checked)} />
      </label>
      {sheet}
    </div>
  )
}
