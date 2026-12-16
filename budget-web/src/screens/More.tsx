import { useEffect, useMemo, useState } from 'react'
import { session } from '../api'
import {
  accountName, active, byMerchant, categoryMap, deleteCategory, deleteRule, describeRule, getState,
  reorderCategories, ruleMatches, saveCategory, saveRule, saveSettings, showToast, syncNow, UNKNOWN, updateAccount, useStore,
  type Category, type Kind, type Rule, type RuleDraft, type State,
} from '../store'
import { ago, count, euroExact, parseEuro, plural } from '../format'
import { disablePush, enablePush, pushStatus, testPush, type PushStatus } from '../push'
import { CategoryBadge, CategoryPicker, Empty, Icon, PageHeader, Sheet } from '../ui'
import { Budgets, NatureChoice, natureHelp } from './Budgets'
import { TxnRow } from './TxnRow'

export function More({ page, preview }: { page: string; preview: boolean }) {
  const s = useStore()
  switch (page) {
    case 'budgetten': return <Budgets s={s} />
    case 'categorieen': return <Categories s={s} />
    case 'regels': return <Rules s={s} />
    case 'meldingen': return <Alerts s={s} />
    case 'rekeningen': return <Accounts s={s} />
    default: return <Menu s={s} preview={preview} />
  }
}

function Menu({ s, preview }: { s: State; preview: boolean }) {
  const budgets = s.categories.filter((c) => c.budget).length
  const items = [
    { href: '#/meer/budgetten', icon: 'target', title: 'Budgetten', sub: budgets ? `${budgets} ingesteld` : 'Nog geen budgetten' },
    { href: '#/meer/categorieen', icon: 'tag', title: 'Categorieën', sub: `${s.categories.length} categorieën` },
    { href: '#/meer/regels', icon: 'rule', title: 'Regels', sub: s.rules.length ? `${plural(s.rules.length, 'regel', 'regels')} delen betalingen automatisch in` : 'Ontstaan vanzelf bij het indelen' },
    { href: '#/meer/meldingen', icon: 'bell', title: 'Meldingen', sub: 'Bericht als een budget (bijna) op is' },
    { href: '#/meer/rekeningen', icon: 'card', title: 'Rekeningen', sub: `${s.accounts.filter((a) => a.included).length} van ${s.accounts.length} tellen mee` },
  ]
  return (
    <div className="page">
      {/* Op een breed scherm staan de vijf onderdelen al in het menu; dan blijft hier alleen de bank en het account over. */}
      <header className="page-header"><h1><span className="phone-only">Meer</span><span className="wide-only">Bank en account</span></h1></header>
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
            <span className="row-title wrap">{s.demo ? 'Voorbeeldgegevens' : 'Via Robberts assistent'}</span>
            <span className="row-sub">
              {s.demo ? 'Er is geen koppeling met de bank ingesteld; je ziet verzonnen betalingen.'
                : `Opgehaald ${ago(s.lastSync)}. De bank zelf is voor het laatst bijgewerkt ${ago(s.bankLastSync)}.`}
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

// ---------------------------------------------------------------- categorieën

const kinds: { kind: Kind; title: string; help: string }[] = [
  { kind: 'EXPENSE', title: 'Uitgaven', help: 'Tellen mee in het budget.' },
  { kind: 'INCOME', title: 'Inkomsten', help: 'Wat er binnenkomt.' },
  { kind: 'EXCLUDED', title: 'Telt niet mee', help: 'Verschuivingen, zoals sparen en overboekingen tussen eigen rekeningen.' },
]
const swatches = ['#3d9a50', '#1f9d8b', '#2f8fa8', '#4a6fa5', '#5b7fd6', '#7b61c9', '#9b5fc0', '#c66aa8', '#d1495b', '#e2574c', '#e07a3f', '#d9a400', '#a0703a', '#6b7280']
const emoji = ['🛒', '🏠', '⚡', '🛡️', '📱', '🚗', '🩺', '💇', '👕', '🔨', '🛍️', '🍽️', '🎭', '✈️', '🎁', '💝', '🏛️', '🏦', '💳', '💼', '📦', '💶', '💰', '🔁', '🐖', '🐶', '👶', '🎓', '⚽', '🎾', '🚲', '☕', '🍺', '🌱', '📚', '🎮', '🧹', '🚿', '💊', '🎵']

function Categories({ s }: { s: State }) {
  const [editing, setEditing] = useState<Category | 'new' | null>(null)
  const move = (c: Category, delta: number) => {
    const same = s.categories.filter((x) => x.kind === c.kind)
    const index = same.indexOf(c)
    const other = same[index + delta]
    if (!other) return
    const ids = s.categories.map((x) => x.id)
    const a = ids.indexOf(c.id)
    const b = ids.indexOf(other.id)
    ids[a] = other.id
    ids[b] = c.id
    reorderCategories(ids)
  }
  return (
    <div className="page">
      <PageHeader title="Categorieën" backTo="#/meer">
        <button className="button button-primary" onClick={() => setEditing('new')}><Icon name="plus" size={16} /> Nieuw</button>
      </PageHeader>
      {kinds.map(({ kind, title, help }) => {
        const list = s.categories.filter((c) => c.kind === kind)
        return (
          <section key={kind}>
            <h2 className="section-title">{title}</h2>
            <p className="muted small">{help}</p>
            <div className="card list">
              {list.map((c, index) => (
                <div key={c.id} className="row">
                  <button className="row-button row-grow" onClick={() => setEditing(c)}>
                    <CategoryBadge category={c} />
                    <span className="row-main">
                      <span className="row-title wrap">{c.name}</span>
                      {c.description && <span className="row-sub">{c.description}</span>}
                    </span>
                  </button>
                  <button className="icon-button" aria-label={`${c.name} omhoog`} disabled={index === 0} onClick={() => move(c, -1)}><span className="rot-up"><Icon name="left" size={16} /></span></button>
                  <button className="icon-button" aria-label={`${c.name} omlaag`} disabled={index === list.length - 1} onClick={() => move(c, 1)}><span className="rot-down"><Icon name="left" size={16} /></span></button>
                </div>
              ))}
            </div>
          </section>
        )
      })}
      {editing && <CategoryEditor s={s} category={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function CategoryEditor({ s, category, initialKind, onSaved, onClose }: {
  s: State; category: Category | null
  /** De soort waarmee een nieuwe categorie begint. */
  initialKind?: Kind
  /** Krijgt de categorie zoals hij is opgeslagen; handig als het aanmaken een tussenstap is. */
  onSaved?: (category: Category) => void
  onClose: () => void
}) {
  const [name, setName] = useState(category?.name ?? '')
  const [description, setDescription] = useState(category?.description ?? '')
  const [icon, setIcon] = useState(category?.icon ?? (initialKind === 'INCOME' ? '💶' : '📦'))
  const [color, setColor] = useState(category?.color ?? swatches[initialKind === 'INCOME' ? 0 : 4])
  const [kind, setKind] = useState<Kind>(category?.kind ?? initialKind ?? 'EXPENSE')
  const [nature, setNature] = useState<Category['nature']>(category?.nature ?? '')
  const [removing, setRemoving] = useState(false)
  // De restpost vult de app zelf: naam, pictogram en kleur zijn vrij, de soort en het bestaan niet.
  const fixed = category?.sys === UNKNOWN
  const used = category ? s.txns.filter((t) => t.cat === category.id).length : 0
  const save = async () => {
    const result = await saveCategory({
      id: category?.id, name, icon, color, kind, budget: category?.budget ?? null, period: category?.period ?? 'M', description, nature: kind === 'EXPENSE' ? nature : '',
    })
    if (result) {
      showToast(category ? 'Categorie aangepast.' : `Categorie ${name.trim()} toegevoegd.`)
      const saved = getState().categories.find((c) => (category ? c.id === category.id : c.name.toLowerCase() === name.trim().toLowerCase()))
      if (saved) onSaved?.(saved)
      onClose()
    }
  }
  if (removing && category) {
    return (
      <CategoryPicker title={`${category.name} verwijderen`}
        subtitle={<>Naar welke categorie gaan de {plural(used, 'betaling', 'betalingen')} en de regels van {category.name}?</>}
        onPick={async (target) => {
          if (target.id === category.id) return
          if (await deleteCategory(category.id, target.id)) onClose()
        }}
        onClose={() => setRemoving(false)} />
    )
  }
  return (
    <Sheet title={category ? 'Categorie aanpassen' : 'Nieuwe categorie'} onClose={onClose}>
      <label className="field">
        <span>Naam</span>
        <input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoFocus={!category} onKeyDown={(event) => event.key === 'Enter' && name.trim() && save()} />
      </label>
      <label className="field">
        <span>Waar is deze categorie voor? (mag leeg)</span>
        <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={200} rows={3}
          placeholder="Bijvoorbeeld: kleine dingen die in geen enkele andere categorie passen" />
      </label>
      {fixed ? (
        <p className="muted small">
          Hier zet de app alle uitgaven neer die hij niet herkent. Je kunt er een budget voor instellen, maar er niet zelf voor kiezen;
          de categorie loopt leeg naarmate je meer indeelt.
        </p>
      ) : (
        <div className="field">
          <span>Soort</span>
          <div className="segmented">
            {kinds.map((k) => <button key={k.kind} className={kind === k.kind ? 'is-active' : ''} onClick={() => setKind(k.kind)}>{k.title}</button>)}
          </div>
        </div>
      )}
      {!fixed && kind === 'EXPENSE' && (
        <div className="field">
          <span>Vaste lasten of wisselend</span>
          <NatureChoice s={s} category={category} value={nature} onChange={setNature} />
          <span className="field-help">{natureHelp}</span>
        </div>
      )}
      <div className="field">
        <span>Pictogram</span>
        <div className="swatches">
          {emoji.map((e) => <button key={e} className={`swatch swatch-emoji${icon === e ? ' is-active' : ''}`} onClick={() => setIcon(e)} aria-label={`Pictogram ${e}`}>{e}</button>)}
        </div>
      </div>
      <div className="field">
        <span>Kleur</span>
        <div className="swatches">
          {swatches.map((c) => <button key={c} className={`swatch${color === c ? ' is-active' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Kleur ${c}`} />)}
        </div>
      </div>
      <div className="button-row">
        {category && !fixed && (
          <button className="button button-danger" onClick={async () => {
            if (used === 0 && !s.rules.some((r) => r.categoryId === category.id)) {
              if (await deleteCategory(category.id, null)) onClose()
            } else setRemoving(true)
          }}>
            <Icon name="trash" size={16} /> Verwijderen
          </button>
        )}
        <button className="button button-primary" disabled={!name.trim()} onClick={save}>Opslaan</button>
      </div>
    </Sheet>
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
    </div>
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
        <span className="row-sub">{account.iban.replace(/(.{4})/g, '$1 ').trim()} · {plural(count, 'betaling', 'betalingen')}</span>
        {account.balance !== null && <span className="row-sub">Saldo {euroExact(Math.round(account.balance * 100))}</span>}
        {account.included && (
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
