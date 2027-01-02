import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { addMonths, euro, monthName, monthShort, parseEuro, parseSignedEuro, plainEuro, today } from '../format'
import type { Place } from '../places'
import { showToast, type State } from '../store'
import { Icon, PageHeader, Sheet } from '../ui'
import { BalanceChart, moneyIn, moneyOut } from './BalanceChart'

interface Extra { id: number; name: string; amount: number; every: number; start: string; end: string; day: number }
interface Settings { budgetId: number; minimum: number; invoiceOwner: string; invoicePostId: number; mainAccount: string; mainBuffer: number; mainDaily: number }
interface MainMonth { month: string; automatic: number; daily: number; large: { name: string; amount: number }[]; start: number; lowest: number }
interface MainPlan { name: string; savingsName: string; balance: number; buffer: number; needed: number; transfer: number; savings: number; months: MainMonth[] }
interface Month { month: string; income: number; expenses: number; extras: number; invoicesEstimated: boolean; pay: number; total: number }
export interface Plan {
  forecast: {
    budget: string; months: Month[]; pay: number; reserve: number; minimum: number; lowest: number; lowestMonth: string | null; free: number
    tips: { level: string; title: string; text: string }[]
    invoices: { number: string; customer: string; amount: number; overdue: boolean; expectedOn: string | null }[]
    warnings: string[]
    /** Alleen als er een rekening voor automatische betalingen gekozen is; dan telt spaargeld mee voor het laagste punt. */
    main: MainPlan | null
  }
  settings: Settings
  people: string[]
  extras: Extra[]
  places: { place: Place; yearly: number | null }[]
  invoiceLink: 'ON' | 'SAMPLE' | 'OFF'
}

const EVERY: Record<number, string> = { 0: 'Eén keer', 1: 'Elke maand', 3: 'Elk kwartaal', 6: 'Elk halfjaar', 12: 'Elk jaar' }
// De vooruitblik komt in euro's van de server; de rest van de app rekent in centen.
export const whole = (amount: number) => euro(amount * 100)
export const text = (value: number | null) => (value === null ? '' : plainEuro(value))

/** Hoe het geld er het komende jaar voor staat: de stand per maand, het laagste punt en wat er te doen is. */
export function PlanPage({ s }: { s: State }) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [error, setError] = useState('')
  const [extra, setExtra] = useState<Extra | 'new' | null>(null)
  const [settings, setSettings] = useState(false)
  useEffect(() => {
    api<Plan>('/plan').then(setPlan, (e: Error) => setError(e.message))
  }, [s.rev])
  const save = async (path: string, body?: unknown, method?: string) => {
    try {
      setPlan(await api<Plan>(path, body, method))
      setExtra(null)
      setSettings(false)
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Dat lukte niet.', { error: true })
    }
  }
  if (!plan) return <div className="page"><PageHeader title="Vooruitblik" backTo="#/meer" /><p className={error ? 'error' : 'muted'}>{error || 'Even geduld…'}</p></div>
  const f = plan.forecast
  const main = f.main
  // Met een maandplan verhuist geld naar het spaargeld; dan zegt alleen de stand van beide samen iets.
  const shown = main ? f.months.map((m) => ({ ...m, pay: m.total })) : f.months
  return (
    <div className="page">
      <PageHeader title="Vooruitblik" backTo="#/meer">
        <button className="button" onClick={() => setSettings(true)}><Icon name="edit" size={16} /> Instellen</button>
      </PageHeader>
      <p className="muted">Het komende jaar volgens {f.budget || 'het budget'}, vanaf wat er nu op de rekeningen staat.</p>

      <div className="card list">
        <div className="row"><span className="row-main"><span className="row-title wrap">Nu op de betaalrekeningen</span>{f.reserve > 0 && <span className="row-sub full">Daarnaast {whole(f.reserve)} aan spaargeld</span>}</span><span className="txn-value">{whole(f.pay)}</span></div>
        <div className="row"><span className="row-main"><span className="row-title wrap">Laagste punt komend jaar</span><span className="row-sub">{f.lowestMonth ? `Eind ${monthName(f.lowestMonth)}` : 'Dat is de stand van nu'}</span></span><span className="txn-value">{whole(f.lowest)}</span></div>
        <div className="row"><span className="row-main"><span className="row-title wrap">{f.free < 0 ? 'Tekort' : 'Te missen'}</span><span className="row-sub full">Op het laagste punt moet er {whole(f.minimum)} staan{main && ', betaalrekeningen en spaargeld samen'}</span></span><strong className={`txn-value${f.free < 0 ? ' error' : ''}`}>{whole(Math.abs(f.free))}</strong></div>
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

      {main && <MainAccount main={main} />}

      <h2 className="section-title">Stand aan het eind van de maand</h2>
      <BalanceChart months={shown} minimum={f.minimum} />
      <details className="card stack bc-table">
        <summary>Alle bedragen per maand</summary>
        <div className="an-table-wrap">
        <table className="an-table">
          <thead><tr><th>Maand</th><th>Erbij</th><th>Eraf</th><th>Stand</th>{!main && f.reserve > 0 && <th>Met spaargeld</th>}</tr></thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.month}>
                <td style={{ whiteSpace: 'nowrap' }}>{monthShort(m.month)}{m.month.endsWith('-01') ? ` ’${m.month.slice(2, 4)}` : ''}{m.invoicesEstimated ? ' *' : ''}</td>
                <td>{whole(moneyIn(m))}</td>
                <td>{whole(moneyOut(m))}</td>
                <td className={m.pay < 0 ? 'error' : ''}>{whole(m.pay)}</td>
                {!main && f.reserve > 0 && <td>{whole(m.total)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </details>
      <p className="muted small">
        {main ? 'De stand op alle betaalrekeningen en het spaargeld samen.' : 'De stand op alle betaalrekeningen samen, als je niets overboekt.'} Deze maand telt alleen wat nog moet komen.
        {f.months.some((m) => m.invoicesEstimated) && ' * Nog geen factuur: het inkomen uit opdrachten is een schatting uit het budget.'}
      </p>

      <div className="card list">
        <a className="row row-button" href="#/meer/geld"><span className="menu-icon"><Icon name="wallet" /></span><span className="row-main"><span className="row-title">Ons geld</span><span className="row-sub">Wat er op elke rekening staat, en welke als betaalrekening meetelt</span></span><Icon name="right" size={18} /></a>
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

      {extra && <ExtraSheet extra={extra === 'new' ? null : extra} onClose={() => setExtra(null)} save={save} />}
      {settings && <SettingsSheet s={s} plan={plan} onClose={() => setSettings(false)} save={save} />}
    </div>
  )
}

/** Wat er op de rekening voor automatische betalingen moet staan om het jaar door te komen, en hoe dat per maand loopt. */
function MainAccount({ main }: { main: MainPlan }) {
  const last = main.months.at(-1)!.month
  // Een klein tekort is geen reden om geld heen en weer te schuiven.
  const small = main.transfer < 0 && -main.transfer <= main.buffer / 2
  const lowest = main.months.reduce((a, b) => (b.lowest < a.lowest ? b : a)).month
  return (
    <>
      <h2 className="section-title">{main.name}: genoeg voor het hele jaar</h2>
      <div className="card list">
        <div className="row"><span className="row-main"><span className="row-title wrap">Er staat nu</span></span><span className="txn-value">{whole(main.balance)}</span></div>
        <div className="row"><span className="row-main"><span className="row-title wrap">Nodig tot en met {monthName(last)}</span><span className="row-sub full">Met {whole(main.buffer)} buffer op het krapste moment, in {monthName(lowest, false)}</span></span><span className="txn-value">{whole(main.needed)}</span></div>
        {small
          ? <div className="row"><span className="row-main"><strong>Staat goed</strong><span className="row-sub full">Het verschil van {whole(-main.transfer)} vangt de buffer op.</span></span></div>
          : <div className="row"><span className="row-main"><strong>{main.transfer < 0 ? 'Te weinig' : 'Kan naar spaargeld'}</strong><span className="row-sub full">{main.transfer < 0 ? `Bijstorten van ${main.savingsName}` : `Eén keer, naar ${main.savingsName}. Daar staat dan ${whole(main.savings)}.`}</span></span><strong className={`txn-value${main.transfer < 0 ? ' error' : ''}`}>{whole(Math.abs(main.transfer))}</strong></div>}
      </div>
      <details className="card stack bc-table">
        <summary>Hoe de rekening per maand loopt</summary>
        <div className="an-table-wrap">
          <table className="an-table">
            <thead><tr><th>Maand</th><th>Op de 1e</th><th>Eraf</th><th>Laagste stand</th></tr></thead>
            <tbody>
              {main.months.map((m, i) => (
                <tr key={m.month}>
                  <td>{i === 0 ? 'Nu' : monthShort(m.month)}{m.large.length > 0 && <><br /><span className="muted small">{m.large.map((l) => `${l.name} ${whole(l.amount)}`).join(', ')}</span></>}</td>
                  <td>{whole(m.start)}</td><td>{whole(m.automatic + m.daily)}</td><td>{whole(m.lowest)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">Na de overboeking van nu. De laagste stand is als alles is afgeschreven{main.months.some((m) => m.daily > 0) && ', ook het dagelijkse geld,'} en het inkomen van die maand nog moet komen.</p>
      </details>
    </>
  )
}

export type Save = (path: string, body?: unknown, method?: string) => Promise<void>

export function Money({ label, value, onChange, sign = '€', help }: { label: string; value: string; onChange: (value: string) => void; sign?: string; help?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <span className="money-input"><span aria-hidden="true">{sign}</span><input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder="–" /></span>
      {help && <span className="field-help">{help}</span>}
    </label>
  )
}

export function Buttons({ valid, onSave, onDelete }: { valid: boolean; onSave: () => Promise<void>; onDelete?: () => Promise<void> }): ReactNode {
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
export const fine = (value: string) => value.trim() === '' || parseEuro(value) !== null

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
  const [account, setAccount] = useState(plan.settings.mainAccount)
  const [buffer, setBuffer] = useState(plainEuro(plan.settings.mainBuffer))
  const [daily, setDaily] = useState(plainEuro(plan.settings.mainDaily))
  const income = new Map(s.categories.filter((c) => c.kind === 'INCOME').map((c) => [c.id, c.name]))
  const valid = [minimum, ...(account ? [buffer, daily] : [])].every((v) => parseEuro(v) !== null)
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
      <Money label="Minimaal op het laagste punt" value={minimum} onChange={setMinimum} help={`Alle betaalrekeningen samen, in de maand van het komende jaar dat er het minst staat. ${account ? 'Spaargeld telt mee.' : 'Spaargeld telt niet mee.'}`} />
      <label className="field">
        <span>Automatische betalingen gaan van</span>
        <select value={account} onChange={(e) => setAccount(e.target.value)}>
          <option value="">Geen vaste rekening</option>
          {plan.places.filter(({ place: p }) => p.accountId && p.kind === 'PAY').map(({ place: p }) => <option key={p.accountId} value={p.accountId!}>{p.name}</option>)}
        </select>
        <span className="field-help">De app rekent uit wat daar voor het hele jaar op moet staan; de rest kan in één keer naar het spaargeld.</span>
      </label>
      {account && (
        <div className="field-row">
          <Money label="Buffer op die rekening" value={buffer} onChange={setBuffer} />
          <Money label="Per dag naar dagelijks betalen" value={daily} onChange={setDaily} />
        </div>
      )}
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
      <Buttons valid={valid && (!owner || post !== 0)} onSave={() => save('/plan/settings', { budgetId, minimum: parseEuro(minimum), invoiceOwner: owner, invoicePostId: owner ? post : 0,
        mainAccount: account, mainBuffer: account ? parseEuro(buffer) : plan.settings.mainBuffer, mainDaily: account ? parseEuro(daily) : plan.settings.mainDaily })} />
    </Sheet>
  )
}
