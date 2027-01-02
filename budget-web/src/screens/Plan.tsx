import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { addMonths, euro, monthName, monthShort, parseEuro, parseSignedEuro, plainEuro, today } from '../format'
import { showToast, type State } from '../store'
import { Icon, PageHeader, Sheet } from '../ui'
import { BalanceChart, moneyIn, moneyOut } from './BalanceChart'

type Kind = 'PAY' | 'RESERVE' | 'INVEST' | 'PENSION' | 'OUT'
interface Place {
  id: number; accountId: string | null; name: string; kind: Kind; balance: number | null; balanceOn: string | null
  rate: number | null; rateLimit: number | null; rateUntil: string | null; rateAfter: number | null
  /** Gevuld als de stand uit de kwartaalrapporten komt. */
  reportAccount: string | null
}
interface Extra { id: number; name: string; amount: number; every: number; start: string; end: string; day: number }
interface Settings { budgetId: number; minimum: number; invoiceOwner: string; invoicePostId: number }
interface Month { month: string; income: number; expenses: number; extras: number; invoicesEstimated: boolean; pay: number; total: number }
interface Plan {
  forecast: {
    budget: string; months: Month[]; pay: number; reserve: number; minimum: number; lowest: number; lowestMonth: string | null; free: number
    tips: { level: string; title: string; text: string }[]
    invoices: { number: string; customer: string; amount: number; overdue: boolean; expectedOn: string | null }[]
    warnings: string[]
  }
  settings: Settings
  people: string[]
  extras: Extra[]
  places: { place: Place; yearly: number | null }[]
  invoiceLink: 'ON' | 'SAMPLE' | 'OFF'
}

const KINDS: Record<Kind, string> = { PAY: 'Betaalrekening', RESERVE: 'Spaargeld', INVEST: 'Beleggingen', PENSION: 'Pensioen', OUT: 'Telt niet mee' }
const EVERY: Record<number, string> = { 0: 'Eén keer', 1: 'Elke maand', 3: 'Elk kwartaal', 6: 'Elk halfjaar', 12: 'Elk jaar' }
// De vooruitblik komt in euro's van de server; de rest van de app rekent in centen.
const whole = (amount: number) => euro(amount * 100)
const percentText = (rate: number) => `${rate.toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
const dayMonth = (date: string) => new Date(date).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' })
const text = (value: number | null) => (value === null ? '' : plainEuro(value))

/** Hoe het geld er het komende jaar voor staat: de stand per maand, het laagste punt en wat er te doen is. */
export function PlanPage({ s }: { s: State }) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [error, setError] = useState('')
  const [place, setPlace] = useState<Place | 'new' | null>(null)
  const [extra, setExtra] = useState<Extra | 'new' | null>(null)
  const [settings, setSettings] = useState(false)
  useEffect(() => {
    api<Plan>('/plan').then(setPlan, (e: Error) => setError(e.message))
  }, [s.rev])
  const save = async (path: string, body?: unknown, method?: string) => {
    try {
      setPlan(await api<Plan>(path, body, method))
      setPlace(null)
      setExtra(null)
      setSettings(false)
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Dat lukte niet.', { error: true })
    }
  }
  if (!plan) return <div className="page"><PageHeader title="Vooruitblik" backTo="#/meer" /><p className={error ? 'error' : 'muted'}>{error || 'Even geduld…'}</p></div>
  const f = plan.forecast
  return (
    <div className="page">
      <PageHeader title="Vooruitblik" backTo="#/meer">
        <button className="button" onClick={() => setSettings(true)}><Icon name="edit" size={16} /> Instellen</button>
      </PageHeader>
      <p className="muted">Het komende jaar volgens {f.budget || 'het budget'}, vanaf wat er nu op de rekeningen staat.</p>

      <div className="card list">
        <div className="row"><span className="row-main"><span className="row-title wrap">Nu op de betaalrekeningen</span>{f.reserve > 0 && <span className="row-sub full">Daarnaast {whole(f.reserve)} aan spaargeld</span>}</span><span className="txn-value">{whole(f.pay)}</span></div>
        <div className="row"><span className="row-main"><span className="row-title wrap">Laagste punt komend jaar</span><span className="row-sub">{f.lowestMonth ? `Eind ${monthName(f.lowestMonth)}` : 'Dat is de stand van nu'}</span></span><span className="txn-value">{whole(f.lowest)}</span></div>
        <div className="row"><span className="row-main"><span className="row-title wrap">{f.free < 0 ? 'Tekort' : 'Te missen'}</span><span className="row-sub full">Op het laagste punt moet er {whole(f.minimum)} staan</span></span><strong className={`txn-value${f.free < 0 ? ' error' : ''}`}>{whole(Math.abs(f.free))}</strong></div>
      </div>

      {f.tips.length > 0 && (
        <>
          <h2 className="section-title">Om te doen</h2>
          <div className="card list">
            {f.tips.map((tip) => (
              <div key={tip.title} className="row">
                <span className="menu-icon"><Icon name={tip.level === 'WARN' ? 'warn' : 'sparkle'} /></span>
                <span className="row-main"><span className="row-title wrap">{tip.title}</span><span className="row-sub full">{tip.text}</span></span>
              </div>
            ))}
          </div>
        </>
      )}
      {f.warnings.length > 0 && <div className="card stack">{f.warnings.map((w) => <p key={w} className="small">{w}</p>)}</div>}

      <h2 className="section-title">Stand aan het eind van de maand</h2>
      <BalanceChart months={f.months} minimum={f.minimum} />
      <details className="card stack bc-table">
        <summary>Alle bedragen per maand</summary>
        <div className="an-table-wrap">
        <table className="an-table">
          <thead><tr><th>Maand</th><th>Erbij</th><th>Eraf</th><th>Stand</th>{f.reserve > 0 && <th>Met spaargeld</th>}</tr></thead>
          <tbody>
            {f.months.map((m) => (
              <tr key={m.month}>
                <td style={{ whiteSpace: 'nowrap' }}>{monthShort(m.month)}{m.month.endsWith('-01') ? ` ’${m.month.slice(2, 4)}` : ''}{m.invoicesEstimated ? ' *' : ''}</td>
                <td>{whole(moneyIn(m))}</td>
                <td>{whole(moneyOut(m))}</td>
                <td className={m.pay < 0 ? 'error' : ''}>{whole(m.pay)}</td>
                {f.reserve > 0 && <td>{whole(m.total)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </details>
      <p className="muted small">
        De stand op alle betaalrekeningen samen, als je niets overboekt. Deze maand telt alleen wat nog moet komen.
        {f.months.some((m) => m.invoicesEstimated) && ' * Nog geen factuur: het inkomen uit opdrachten is een schatting uit het budget.'}
      </p>

      <h2 className="section-title">Waar het geld staat</h2>
      <div className="card list">
        {plan.places.map(({ place: p, yearly }) => (
          <button key={p.accountId ?? p.id} className="row row-button" onClick={() => setPlace(p)}>
            <span className="row-main">
              <span className="row-title wrap">{p.name}</span>
              <span className="row-sub">{KINDS[p.kind]}{p.rate !== null && ` · ${percentText(p.rate)} rente`}{yearly !== null && yearly > 0 && `, ${whole(yearly)} per jaar`}{p.reportAccount && p.balanceOn && ` · stand van ${dayMonth(p.balanceOn)}`}</span>
            </span>
            <span className="txn-value">{p.balance === null ? '–' : whole(p.balance)}</span>
            <Icon name="right" size={18} />
          </button>
        ))}
        <button className="row row-button" onClick={() => setPlace('new')}><span className="menu-icon"><Icon name="plus" /></span><span className="row-main"><span className="row-title">Zelf een rekening toevoegen</span><span className="row-sub">Voor een rekening zonder koppeling, zoals beleggingen of pensioen</span></span></button>
      </div>

      <h2 className="section-title">Niet in het budget</h2>
      <div className="card list">
        {plan.extras.map((e) => (
          <button key={e.id} className="row row-button" onClick={() => setExtra(e)}>
            <span className="row-main"><span className="row-title wrap">{e.name}</span><span className="row-sub">{EVERY[e.every]} vanaf {monthName(e.start)}{e.end && ` tot en met ${monthName(e.end)}`}</span></span>
            <span className="txn-value">{e.amount > 0 ? '+' : ''}{whole(e.amount)}</span>
            <Icon name="right" size={18} />
          </button>
        ))}
        <button className="row row-button" onClick={() => setExtra('new')}><span className="menu-icon"><Icon name="plus" /></span><span className="row-main"><span className="row-title">Toevoegen</span><span className="row-sub">Zoals pensioeninleg, of minder salaris in de vakantie</span></span></button>
      </div>

      {f.invoices.length > 0 && (
        <>
          <h2 className="section-title">Openstaande facturen{plan.invoiceLink === 'SAMPLE' ? ' (voorbeeld)' : ''}</h2>
          <div className="card list">
            {f.invoices.map((i) => (
              <div key={i.number} className="row">
                <span className="row-main"><span className="row-title wrap">{i.customer}</span><span className="row-sub">{i.number} · {i.expectedOn ? `verwacht ${Number(i.expectedOn.slice(8))} ${monthName(i.expectedOn.slice(0, 7), false)}` : 'onzeker, telt niet mee'}{i.overdue && ' · te laat'}</span></span>
                <span className="txn-value">{whole(i.amount)}</span>
              </div>
            ))}
          </div>
          <p className="muted small">Zonder btw, want die moet nog worden afgedragen.</p>
        </>
      )}

      {place && <PlaceSheet place={place === 'new' ? null : place} onClose={() => setPlace(null)} save={save} />}
      {extra && <ExtraSheet extra={extra === 'new' ? null : extra} onClose={() => setExtra(null)} save={save} />}
      {settings && <SettingsSheet s={s} plan={plan} onClose={() => setSettings(false)} save={save} />}
    </div>
  )
}

type Save = (path: string, body?: unknown, method?: string) => Promise<void>

function Money({ label, value, onChange, sign = '€', help }: { label: string; value: string; onChange: (value: string) => void; sign?: string; help?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <span className="money-input"><span aria-hidden="true">{sign}</span><input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder="–" /></span>
      {help && <span className="field-help">{help}</span>}
    </label>
  )
}

function Buttons({ valid, onSave, onDelete }: { valid: boolean; onSave: () => Promise<void>; onDelete?: () => Promise<void> }): ReactNode {
  const [working, setWorking] = useState(false)
  const run = async (action: () => Promise<void>) => {
    setWorking(true)
    await action()
    setWorking(false)
  }
  return (
    <div className="button-row">
      {onDelete && <button className="button button-danger" disabled={working} onClick={() => void run(onDelete)}><Icon name="trash" size={16} /> Verwijderen</button>}
      <button className="button button-primary" disabled={working || !valid} onClick={() => void run(onSave)}>Opslaan</button>
    </div>
  )
}

/** Leeg mag; iets wat geen bedrag is niet. */
const fine = (value: string) => value.trim() === '' || parseEuro(value) !== null

function PlaceSheet({ place, onClose, save }: { place: Place | null; onClose: () => void; save: Save }) {
  const linked = !!place?.accountId
  const [name, setName] = useState(place?.name ?? '')
  const [kind, setKind] = useState<Kind>(place?.kind ?? 'INVEST')
  const [balance, setBalance] = useState(text(place?.balance ?? null))
  const [rate, setRate] = useState(text(place?.rate ?? null))
  const [limit, setLimit] = useState(text(place?.rateLimit ?? null))
  const [until, setUntil] = useState(place?.rateUntil ?? '')
  const [after, setAfter] = useState(text(place?.rateAfter ?? null))
  const withRate = kind === 'PAY' || kind === 'RESERVE'
  const valid = (linked || (name.trim() !== '' && parseEuro(balance) !== null)) && [rate, limit, after].every(fine)
  return (
    <Sheet title={place?.name ?? 'Rekening toevoegen'} onClose={onClose}>
      {!linked && <label className="field"><span>Naam</span><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Beleggingsrekening" /></label>}
      {!linked && <Money label="Wat staat er nu?" value={balance} onChange={setBalance} help={place?.balanceOn ? `${place.reportAccount ? 'Stand van' : 'Laatst ingevuld op'} ${new Date(place.balanceOn).toLocaleDateString('nl-NL')}.${place.reportAccount ? ' Een nieuwer kwartaalrapport past dit vanzelf aan.' : ''}` : undefined} />}
      {place?.reportAccount && <p className="small"><a className="link" href="#/meer/beleggingen">Waarde, inleg en rendement per kwartaal</a><br /><span className="muted">Verwijder je deze rekening, dan gaan de ingelezen rapporten ook weg.</span></p>}
      <label className="field">
        <span>Waar is het geld voor?</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{(Object.keys(KINDS) as Kind[]).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}</select>
        <span className="field-help">Alleen betaalrekeningen tellen mee voor het laagste punt.</span>
      </label>
      {withRate && (
        <>
          <div className="field-row">
            <Money label="Rente nu" sign="%" value={rate} onChange={setRate} />
            <Money label="Tot dit bedrag" value={limit} onChange={setLimit} />
          </div>
          <div className="field-row">
            <label className="field"><span>Geldt tot en met</span><input type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></label>
            <Money label="Rente daarna" sign="%" value={after} onChange={setAfter} />
          </div>
          <p className="field-help">“Rente daarna” geldt ook voor het geld boven het maximum. Geen maximum of einddatum? Laat die vakken leeg.</p>
        </>
      )}
      <Buttons valid={valid}
        onSave={() => save('/plan/places', { id: place?.id ?? 0, accountId: place?.accountId ?? null, name, kind, balance: linked ? null : parseEuro(balance),
          rate: withRate ? parseEuro(rate) : null, rateLimit: withRate ? parseEuro(limit) : null, rateUntil: withRate && until ? until : null, rateAfter: withRate ? parseEuro(after) : null })}
        onDelete={place && !linked ? () => save(`/plan/places/${place.id}`, undefined, 'DELETE') : undefined} />
    </Sheet>
  )
}

function ExtraSheet({ extra, onClose, save }: { extra: Extra | null; onClose: () => void; save: Save }) {
  const [name, setName] = useState(extra?.name ?? '')
  const [out, setOut] = useState((extra?.amount ?? -1) < 0)
  const [amount, setAmount] = useState(extra ? plainEuro(Math.abs(extra.amount)) : '')
  const [every, setEvery] = useState(extra?.every ?? 1)
  const [start, setStart] = useState(extra?.start ?? today().slice(0, 7))
  const [end, setEnd] = useState(extra?.end ?? '')
  const [day, setDay] = useState(String(extra?.day ?? 1))
  const value = parseSignedEuro(amount)
  const months = Array.from({ length: 36 }, (_, i) => addMonths(today().slice(0, 7), i))
  const withCurrent = (current: string) => (current && !months.includes(current) ? [current, ...months] : months)
  const valid = name.trim() !== '' && value !== null && value > 0 && /^([1-9]|[12]\d|3[01])$/.test(day) && (every === 0 || end === '' || end >= start)
  return (
    <Sheet title={extra?.name ?? 'Buiten het budget'} onClose={onClose}>
      <label className="field"><span>Naam</span><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Pensioeninleg" /></label>
      <div className="field"><span>Gaat het eraf of komt het erbij?</span>
        <div className="segmented"><button className={out ? 'is-active' : ''} onClick={() => setOut(true)}>Eraf</button><button className={out ? '' : 'is-active'} onClick={() => setOut(false)}>Erbij</button></div>
      </div>
      <Money label="Bedrag per keer" value={amount} onChange={setAmount} help="Minder salaris in een maand vul je in als “Eraf”." />
      <div className="field-row">
        <label className="field"><span>Hoe vaak</span><select value={every} onChange={(e) => setEvery(Number(e.target.value))}>{[0, 1, 3, 6, 12].map((n) => <option key={n} value={n}>{EVERY[n]}</option>)}</select></label>
        <label className="field"><span>Dag van de maand</span><input inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value)} /></label>
      </div>
      <div className="field-row">
        <label className="field"><span>{every === 0 ? 'In' : 'Vanaf'}</span><select value={start} onChange={(e) => setStart(e.target.value)}>{withCurrent(start).map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</select></label>
        {every !== 0 && <label className="field"><span>Tot en met</span><select value={end} onChange={(e) => setEnd(e.target.value)}><option value="">Loopt door</option>{withCurrent(end).map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</select></label>}
      </div>
      <Buttons valid={valid}
        onSave={() => save('/plan/extras', { id: extra?.id ?? 0, name, amount: out ? -value! : value, every, start, end: every === 0 ? '' : end, day: Number(day) })}
        onDelete={extra ? () => save(`/plan/extras/${extra.id}`, undefined, 'DELETE') : undefined} />
    </Sheet>
  )
}

function SettingsSheet({ s, plan, onClose, save }: { s: State; plan: Plan; onClose: () => void; save: Save }) {
  const [budgetId, setBudgetId] = useState(plan.settings.budgetId)
  const [minimum, setMinimum] = useState(plainEuro(plan.settings.minimum))
  const [owner, setOwner] = useState(plan.settings.invoiceOwner)
  const [post, setPost] = useState(plan.settings.invoicePostId)
  const income = new Map(s.categories.filter((c) => c.kind === 'INCOME').map((c) => [c.id, c.name]))
  const valid = parseEuro(minimum) !== null
  return (
    <Sheet title="Vooruitblik instellen" onClose={onClose}>
      <label className="field">
        <span>Reken met</span>
        <select value={budgetId} onChange={(e) => setBudgetId(Number(e.target.value))}>
          <option value={0}>Het actieve budget</option>
          {s.budgets.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <span className="field-help">Geldt ook voor de maandmail. Je actieve budget verandert er niet door.</span>
      </label>
      <Money label="Minimaal op het laagste punt" value={minimum} onChange={setMinimum} help="Alle betaalrekeningen samen, in de maand van het komende jaar dat er het minst staat. Spaargeld telt niet mee." />
      <label className="field">
        <span>Facturen van</span>
        <select value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Geen facturen gebruiken</option>{plan.people.map((p) => <option key={p} value={p}>{p}</option>)}</select>
        {plan.invoiceLink === 'OFF' && <span className="field-hint">De koppeling met de facturen is op de server nog niet ingesteld.</span>}
      </label>
      {owner && (
        <label className="field">
          <span>In plaats van deze inkomsten in het budget</span>
          <select value={post} onChange={(e) => setPost(Number(e.target.value))}>
            <option value={0}>Kies een post</option>
            {s.posts.filter((p) => income.has(p.categoryId)).map((p) => <option key={p.id} value={p.id}>{income.get(p.categoryId)}: {p.name}</option>)}
          </select>
          <span className="field-help">Zijn er nog geen facturen voor een maand, dan telt het bedrag uit het budget.</span>
        </label>
      )}
      <Buttons valid={valid && (!owner || post !== 0)} onSave={() => save('/plan/settings', { budgetId, minimum: parseEuro(minimum), invoiceOwner: owner, invoicePostId: owner ? post : 0 })} />
    </Sheet>
  )
}
