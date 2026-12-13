import { useEffect, useMemo, useRef, useState } from 'react'
import { session } from '../api'
import {
  active, averages, byMerchant, categoryMap, deleteCategory, deleteRule, describeRule, itemsByCategory, reorderCategories, ruleMatches, saveBudgets,
  saveCategory, saveRule, saveSettings, showToast, syncNow, UNKNOWN, updateAccount, useStore,
  type Category, type Item, type Kind, type Rule, type RuleDraft, type State,
} from '../store'
import { recurring } from '../recurring'
import { inBudget, ItemEditor, itemWhen, TakeOver } from './Items'
import { ago, euro, euroExact, parseEuro, plural } from '../format'
import { disablePush, enablePush, pushStatus, testPush, type PushStatus } from '../push'
import { CategoryBadge, CategoryPicker, Empty, go, Icon, PageHeader, Sheet } from '../ui'
import { roundUp } from './CategoryDetail'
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
      <header className="page-header"><h1>Meer</h1></header>
      <div className="card list">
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

// ---------------------------------------------------------------- budgetten

function Budgets({ s }: { s: State }) {
  const expense = s.categories.filter((c) => c.kind === 'EXPENSE')
  const average = averages(s)
  const entryOf = (c: Category) => ({ text: c.budget ? String(c.budget).replace('.', ',') : '', per: c.period })
  const [form, setForm] = useState<Record<number, { text: string; per: 'M' | 'Y' }>>(() => Object.fromEntries(expense.map((c) => [c.id, entryOf(c)])))
  const [post, setPost] = useState<{ item?: Item; categoryId: number } | null>(null)
  const [takeOver, setTakeOver] = useState<number | 'all' | null>(null)
  // Na een wijziging ververst alleen wat op de server veranderd is; een bedrag dat je net hebt getypt blijft staan.
  const stored = useRef(new Map(expense.map((c) => [c.id, `${c.budget}|${c.period}`])))
  useEffect(() => setForm((old) => {
    const next = { ...old }
    for (const c of expense) {
      const key = `${c.budget}|${c.period}`
      if (stored.current.get(c.id) !== key || !next[c.id]) next[c.id] = entryOf(c)
      stored.current.set(c.id, key)
    }
    return next
  }), [s.rev])
  const posts = itemsByCategory(s)
  /** Wat de terugkerende posten van een categorie gemiddeld per maand kosten, in euro's. */
  const postsMonthly = (c: Category) => (posts.get(c.id) ?? []).reduce((total, item) => total + (item.every > 0 ? item.amount / item.every : 0), 0)
  const missing = recurring(s).filter((r) => !inBudget(s, r))

  const changed = expense.filter((c) => {
    const value = parseEuro(form[c.id]?.text ?? '') || null
    return value !== (c.budget || null) || (value !== null && form[c.id].per !== c.period)
  })
  const monthlyTotal = expense.reduce((sum, c) => {
    const value = parseEuro(form[c.id]?.text ?? '') ?? 0
    return sum + (form[c.id]?.per === 'Y' ? value / 12 : value) + postsMonthly(c)
  }, 0)
  const set = (id: number, patch: Partial<{ text: string; per: 'M' | 'Y' }>) => setForm((f) => ({ ...f, [id]: { ...f[id], ...patch } }))
  const suggestion = (c: Category, per: 'M' | 'Y') => {
    // Wat al als post in het budget staat, hoeft niet nog eens in het maandbedrag.
    const monthly = (average.byCat.get(c.id) ?? 0) / 100 - postsMonthly(c)
    return monthly > 0 ? roundUp(per === 'Y' ? monthly * 12 : monthly) : 0
  }
  const fillAll = () => setForm((f) => {
    const next = { ...f }
    for (const c of expense) if (!next[c.id].text && suggestion(c, next[c.id].per) > 0) next[c.id] = { ...next[c.id], text: String(suggestion(c, next[c.id].per)) }
    return next
  })
  const save = async () => {
    const budgets = changed.map((c) => ({ id: c.id, budget: parseEuro(form[c.id].text) || null, period: form[c.id].per }))
    if (await saveBudgets(budgets, `${plural(budgets.length, 'budget', 'budgetten')} opgeslagen.`)) go('#/')
  }

  return (
    <div className="page has-footer">
      <PageHeader title="Budgetten" backTo="#/meer" />
      <p className="muted">
        Vul in wat je per categorie per maand wilt uitgeven. Een post is een bedrag dat in bepaalde maanden daar bovenop komt,
        zoals een kwartaalnota, een jaarpremie of een vakantie. Leeg laten mag: dan houdt de app die categorie wel bij, maar zonder grens.
        {average.months > 0 && ` Het gemiddelde is berekend over de laatste ${plural(average.months, 'volle maand', 'volle maanden')}.`}
      </p>
      <div className="button-row button-row-left">
        {average.months > 0 && <button className="button" onClick={fillAll}>Vul lege budgetten met het gemiddelde</button>}
        {missing.length > 0 && (
          <button className="button" onClick={() => setTakeOver('all')}>Neem {plural(missing.length, 'vaste last', 'vaste lasten')} over</button>
        )}
      </div>
      <div className="card list">
        {expense.map((c) => {
          const entry = form[c.id] ?? { text: '', per: c.period }
          const hint = suggestion(c, entry.per)
          const times = entry.per === 'Y' ? 12 : 1
          const usual = (average.byCat.get(c.id) ?? 0) * times
          const inPosts = postsMonthly(c) * 100 * times
          const usualText = `Gemiddeld ${euro(usual)} per ${entry.per === 'Y' ? 'jaar' : 'maand'}${inPosts > 0 ? `, waarvan ${euro(inPosts)} in posten` : ''}`
          return (
            <div key={c.id} className="row budget-edit">
              <CategoryBadge category={c} size={32} />
              <span className="budget-name">{c.name}</span>
              <span className="money-input">
                <span aria-hidden="true">€</span>
                <input inputMode="decimal" value={entry.text} placeholder="–" aria-label={`Budget voor ${c.name}`}
                  onChange={(event) => set(c.id, { text: event.target.value })} />
              </span>
              <button className="per-toggle" onClick={() => set(c.id, { per: entry.per === 'M' ? 'Y' : 'M' })}
                aria-label={`Per ${entry.per === 'M' ? 'maand' : 'jaar'}; tik om te wisselen`}>
                {entry.per === 'M' ? '/mnd' : '/jaar'}
              </button>
              {hint > 0 ? (
                <button className="link budget-hint" onClick={() => set(c.id, { text: String(hint) })}>{usualText} · neem {euro(hint * 100)}</button>
              ) : <span className="budget-hint muted">{usual > 0 ? `${usualText}.` : 'Nog geen uitgaven in deze categorie'}</span>}
              {c.sys !== UNKNOWN && (
                <div className="budget-posts">
                  {(posts.get(c.id) ?? []).map((item) => (
                    <button key={item.id} className="post-line" onClick={() => setPost({ item, categoryId: c.id })}>
                      <span>{item.name} <span className="muted">· {itemWhen(item)}</span></span>
                      <span>{euro(Math.round(item.amount * 100))}</span>
                    </button>
                  ))}
                  <div className="post-links">
                    <button className="link" onClick={() => setPost({ categoryId: c.id })}>+ Post toevoegen</button>
                    {missing.some((r) => r.categoryId === c.id) && (
                      <button className="link" onClick={() => setTakeOver(c.id)}>
                        Neem {plural(missing.filter((r) => r.categoryId === c.id).length, 'vaste last', 'vaste lasten')} over
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="footer-bar">
        <span>Gemiddeld <strong>{euro(monthlyTotal * 100)}</strong> per maand</span>
        <button className="button button-primary" disabled={changed.length === 0 || s.busy > 0} onClick={save}>Opslaan</button>
      </div>
      {post && <ItemEditor s={s} item={post.item} categoryId={post.categoryId} onClose={() => setPost(null)} />}
      {takeOver !== null && <TakeOver s={s} categoryId={takeOver === 'all' ? undefined : takeOver} onClose={() => setTakeOver(null)} />}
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
                    <span className="row-main"><span className="row-title wrap">{c.name}</span></span>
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

function CategoryEditor({ s, category, onClose }: { s: State; category: Category | null; onClose: () => void }) {
  const [name, setName] = useState(category?.name ?? '')
  const [icon, setIcon] = useState(category?.icon ?? '📦')
  const [color, setColor] = useState(category?.color ?? swatches[4])
  const [kind, setKind] = useState<Kind>(category?.kind ?? 'EXPENSE')
  const [removing, setRemoving] = useState(false)
  // De restpost vult de app zelf: naam, pictogram en kleur zijn vrij, de soort en het bestaan niet.
  const fixed = category?.sys === UNKNOWN
  const used = category ? s.txns.filter((t) => t.cat === category.id).length : 0
  const save = async () => {
    const result = await saveCategory({ id: category?.id, name, icon, color, kind, budget: category?.budget ?? null, period: category?.period ?? 'M' })
    if (result) {
      showToast(category ? 'Categorie aangepast.' : `Categorie ${name} toegevoegd.`)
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
        Een regel deelt bestaande en nieuwe betalingen automatisch in. Passen er meerdere, dan wint de regel met de meeste voorwaarden;
        een eigen keuze voor één betaling gaat altijd voor.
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
  const [min, setMin] = useState(rule?.amountMin != null ? String(rule.amountMin).replace('.', ',') : '')
  const [max, setMax] = useState(rule?.amountMax != null ? String(rule.amountMax).replace('.', ',') : '')
  const [picking, setPicking] = useState(false)
  const category = categoryId !== null ? categoryMap(s).get(categoryId) : undefined
  const known = merchants.find((m) => m.name.toLowerCase() === merchant.trim().toLowerCase())
  // Een regel die al bestaat mag zijn tegenpartij houden, ook als die nu geen betalingen heeft.
  const key = merchant.trim() ? known?.key ?? (rule?.merchantKey && merchant === rule.merchantKey ? rule.merchantKey : merchantKeyOf(merchant)) : ''
  const unknown = merchant.trim() !== '' && !known && !(rule?.merchantKey && key === rule.merchantKey)
  const draft: RuleDraft = { id: rule?.id, categoryId: categoryId ?? 0, merchantKey: key, contains: contains.trim(), direction, amountMin: parseEuro(min), amountMax: parseEuro(max) }
  const valid = categoryId !== null && !unknown && (key !== '' || contains.replace(/\s/g, '').length >= 3)
  const matches = useMemo(() => (key || contains.replace(/\s/g, '').length >= 3 ? active(s).filter((t) => ruleMatches(draft, t, s.mixed)) : []),
    [s.rev, key, contains, direction, min, max])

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
        {s.accounts.map((account) => <AccountRow key={account.id} account={account} count={s.txns.filter((t) => t.acc === account.id).length} />)}
      </div>
    </div>
  )
}

function AccountRow({ account, count }: { account: State['accounts'][number]; count: number }) {
  const [label, setLabel] = useState(account.label)
  useEffect(() => setLabel(account.label), [account.label])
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
      </span>
      <label className="switch-label">
        <span className="small muted">{account.included ? 'Telt mee' : 'Telt niet mee'}</span>
        <input type="checkbox" className="switch" checked={account.included} onChange={(event) => updateAccount(account.id, label, event.target.checked)} />
      </label>
    </div>
  )
}
