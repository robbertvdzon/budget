import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { addMonths, euro, monthName, monthShort, parseEuro, parseSignedEuro, plainEuro, today } from '../format'
import type { Place } from '../places'
import { showToast, type State } from '../store'
import { Icon, PageHeader, Sheet } from '../ui'
import { BalanceChart, moneyIn, moneyOut } from './BalanceChart'
import { YearChart, type Schedule } from './YearChart'

interface Extra { id: number; name: string; amount: number; every: number; start: string; end: string; day: number }
interface Settings { budgetId: number; minimum: number; invoiceOwner: string; invoicePostId: number; mainAccount: string; mainMax: number; mainAlarm: number; dailyAccount: string; daily: number; dailyBuffer: number; dailyAlarm: number }
interface FlowAccount { role: 'MAIN' | 'SAVINGS' | 'DAILY'; name: string; balance: number; state: 'OK' | 'WATCH' | 'ACTION' | 'UNKNOWN'; note: string }
type Status = 'ON_TRACK' | 'BEHIND' | 'ACTION' | 'UNKNOWN'
interface Month { month: string; income: number; expenses: number; extras: number; invoicesEstimated: boolean; pay: number; total: number }
export interface Plan {
  forecast: {
    budget: string; months: Month[]; pay: number; reserve: number; minimum: number; lowest: number; lowestMonth: string | null; free: number
    tips: { level: string; title: string; text: string }[]
    invoices: { number: string; customer: string; amount: number; overdue: boolean; expectedOn: string | null }[]
    warnings: string[]
    /** Alleen als er een rekening voor automatische betalingen gekozen is; dan telt spaargeld mee voor het laagste punt. */
    flow: { accounts: FlowAccount[] } | null
    /** `null` zolang er geen budget voor dit jaar is. */
    schedule: Schedule | null
    status: Status
    actions: { key: string; title: string; text: string }[]
    upcoming: { month: string; name: string; amount: number }[]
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
  const flow = f.flow
  const tips = f.tips.filter((t) => t.level !== 'WARN')
  // Met een geldplan verhuist geld naar het spaargeld; dan zegt alleen de stand van beide samen iets.
  const shown = flow ? f.months.map((m) => ({ ...m, pay: m.total })) : f.months
  return (
    <div className="page">
      <PageHeader title="Vooruitblik" backTo="#/meer">
        <button className="button" onClick={() => setSettings(true)}><Icon name="edit" size={16} /> Instellen</button>
      </PageHeader>
      <StatusCard status={f.status} schedule={f.schedule} warning={f.warnings[0]} />
      {f.actions.length > 0 && (
        <>
          <h2 className="section-title">Om te doen</h2>
          <div className="card list">
            {f.actions.map((a) => (
              <div key={a.key} className="row">
                <span className="menu-icon is-over"><Icon name="warn" /></span>
                <span className="row-main"><span className="row-title wrap">{a.title}</span><span className="row-sub full">{a.text}</span></span>
              </div>
            ))}
          </div>
        </>
      )}

      {flow && <FlowCard accounts={flow.accounts} settings={plan.settings} />}

      {f.schedule && (
        <>
          <h2 className="section-title">Al ons geld samen dit jaar</h2>
          <YearChart schedule={f.schedule} minimum={f.minimum} />
          <p className="muted small">Betaalrekeningen en spaargeld, aan het eind van elke maand. Geld verschuiven verandert niets aan deze lijn; meer uitgeven dan {f.budget || 'het budget'} wel.</p>
        </>
      )}

      {f.upcoming.length > 0 && (
        <>
          <h2 className="section-title">Komt eraan</h2>
          <div className="card list">
            {f.upcoming.slice(0, 8).map((u, i) => (
              <div key={`${u.month}${i}`} className="row"><span className="row-main"><span className="row-title wrap">{u.name}</span><span className="row-sub">{monthName(u.month)}</span></span><span className={`txn-value${u.amount > 0 ? ' is-in' : ''}`}>{u.amount > 0 ? '+' : ''}{whole(u.amount)}</span></div>
            ))}
          </div>
          <p className="muted small">Grote bedragen die niet elke maand komen. Ze zitten al in het plan.</p>
        </>
      )}

      {tips.length > 0 && (
        <>
          <h2 className="section-title">Handig om te weten</h2>
          <div className="card list">
            {tips.map((tip) => <div key={tip.title} className="row"><span className="menu-icon"><Icon name="sparkle" /></span><span className="row-main"><span className="row-title wrap">{tip.title}</span><span className="row-sub full">{tip.text}</span></span></div>)}
          </div>
        </>
      )}
      {f.warnings.length > 0 && <div className="card stack">{f.warnings.map((w) => <p key={w} className="small">{w}</p>)}</div>}

      <h2 className="section-title">Komend jaar per maand</h2>
      <div className="card list">
        <div className="row"><span className="row-main"><span className="row-title wrap">Laagste punt</span><span className="row-sub">{f.lowestMonth ? `Eind ${monthName(f.lowestMonth)}` : 'Dat is de stand van nu'}</span></span><span className="txn-value">{whole(f.lowest)}</span></div>
        <div className="row"><span className="row-main"><span className="row-title wrap">{f.free < 0 ? 'Onder jullie minimum' : 'Boven jullie minimum'}</span><span className="row-sub full">Op het laagste punt moet er {whole(f.minimum)} staan{flow && ', betaalrekeningen en spaargeld samen'}</span></span><strong className={`txn-value${f.free < 0 ? ' error' : ''}`}>{whole(Math.abs(f.free))}</strong></div>
      </div>
      <BalanceChart months={shown} minimum={f.minimum} />
      <details className="card stack bc-table">
        <summary>Alle bedragen per maand</summary>
        <div className="an-table-wrap">
        <table className="an-table">
          <thead><tr><th>Maand</th><th>Erbij</th><th>Eraf</th><th>Stand</th>{!flow && f.reserve > 0 && <th>Met spaargeld</th>}</tr></thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.month}>
                <td style={{ whiteSpace: 'nowrap' }}>{monthShort(m.month)}{m.month.endsWith('-01') ? ` ’${m.month.slice(2, 4)}` : ''}{m.invoicesEstimated ? ' *' : ''}</td>
                <td>{whole(moneyIn(m))}</td>
                <td>{whole(moneyOut(m))}</td>
                <td className={m.pay < 0 ? 'error' : ''}>{whole(m.pay)}</td>
                {!flow && f.reserve > 0 && <td>{whole(m.total)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </details>
      <p className="muted small">
        {flow ? 'De stand op alle betaalrekeningen en het spaargeld samen.' : 'De stand op alle betaalrekeningen samen, als je niets overboekt.'} Deze maand telt alleen wat nog moet komen.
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

const STATUS: Record<Status, { title: string; icon: string; look: string }> = {
  ON_TRACK: { title: 'Op schema', icon: 'check', look: 'is-good' },
  BEHIND: { title: 'Achter op schema', icon: 'warn', look: 'is-warn' },
  ACTION: { title: 'Er is iets te doen', icon: 'warn', look: 'is-over' },
  UNKNOWN: { title: 'Niet zeker', icon: 'warn', look: 'is-warn' },
}

/** Het antwoord waar je voor komt: ligt het op schema, en moet er iets gebeuren? */
function StatusCard({ status, schedule, warning }: { status: Status; schedule: Schedule | null; warning?: string }) {
  const { title, icon, look } = STATUS[status]
  const gap = schedule && (Math.abs(schedule.ahead) < 50 ? 'Precies volgens het plan van dit jaar.' : `${whole(Math.abs(schedule.ahead))} ${schedule.ahead < 0 ? 'achter op' : 'voor op'} het plan van dit jaar.`)
  return (
    <div className={`card fl-status ${look}`}>
      <Icon name={icon} size={28} />
      <div><strong>{title}</strong>
        <p>{status === 'UNKNOWN' ? warning ?? 'Er is nog geen budget voor dit jaar.' : `${status === 'ACTION' ? 'Hieronder staat wat. ' : ''}${gap ?? ''}${status === 'ON_TRACK' || status === 'BEHIND' ? ' Jullie hoeven nu niets te doen.' : ''}`}</p>
      </div>
    </div>
  )
}

const STATE: Record<FlowAccount['state'], { text: string; look: string }> = { OK: { text: 'Goed', look: 'is-good' }, WATCH: { text: 'Let op', look: 'is-warn' }, ACTION: { text: 'Actie', look: 'is-over' }, UNKNOWN: { text: 'Onbekend', look: '' } }

/** De weg van het geld: drie rekeningen onder elkaar, met ertussen wat er vanzelf gaat. */
function FlowCard({ accounts, settings }: { accounts: FlowAccount[]; settings: Settings }) {
  const between: Record<FlowAccount['role'], string> = { MAIN: 'Al het inkomen komt hier binnen', SAVINGS: settings.mainMax > 0 ? `Alles boven ${whole(settings.mainMax)}` : 'Wat niet nodig is', DAILY: `Elke dag ${whole(settings.daily)}` }
  return (
    <>
      <h2 className="section-title">Zo loopt het geld</h2>
      <div className="card fl-flow">
        {accounts.map((a) => {
          const marks = a.role === 'DAILY' ? [settings.dailyAlarm, settings.dailyBuffer] : []
          const full = a.role === 'MAIN' ? settings.mainMax : a.role === 'DAILY' ? settings.dailyBuffer * 2 : 0
          return (
            <div key={a.role} className="fl-step">
              <p className="fl-between"><span aria-hidden="true">↓</span> {between[a.role]}</p>
              <div className="fl-head"><span className="row-title wrap">{a.name}</span><strong>{a.state === 'UNKNOWN' ? '–' : whole(a.balance)}</strong></div>
              {full > 0 && a.state !== 'UNKNOWN' && (
                <div className={`fl-meter ${STATE[a.state].look}`} aria-hidden="true">
                  <i style={{ width: `${Math.max(0, Math.min(100, (a.balance / full) * 100))}%` }} />
                  {marks.map((m) => <b key={m} style={{ left: `${(m / full) * 100}%` }} />)}
                </div>
              )}
              <p className="fl-note"><span className={`fl-state ${STATE[a.state].look}`}>{STATE[a.state].text}</span> {a.note}</p>
              {marks.length > 0 && a.state !== 'UNKNOWN' && <p className="muted small">Streepjes: mail onder {whole(settings.dailyAlarm)}, en de buffer van {whole(settings.dailyBuffer)}.</p>}
            </div>
          )
        })}
      </div>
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
  const [max, setMax] = useState(plainEuro(plan.settings.mainMax))
  const [alarm, setAlarm] = useState(plainEuro(plan.settings.mainAlarm))
  const [dailyAccount, setDailyAccount] = useState(plan.settings.dailyAccount)
  const [daily, setDaily] = useState(plainEuro(plan.settings.daily))
  const [buffer, setBuffer] = useState(plainEuro(plan.settings.dailyBuffer))
  const [dailyAlarm, setDailyAlarm] = useState(plainEuro(plan.settings.dailyAlarm))
  const pay = plan.places.filter(({ place: p }) => p.accountId && p.kind === 'PAY')
  const income = new Map(s.categories.filter((c) => c.kind === 'INCOME').map((c) => [c.id, c.name]))
  const valid = [minimum, max, alarm, daily, buffer, dailyAlarm].every((v) => parseEuro(v) !== null) && parseEuro(dailyAlarm)! <= parseEuro(buffer)! && (!account || account !== dailyAccount)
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
          {pay.map(({ place: p }) => <option key={p.accountId} value={p.accountId!}>{p.name}</option>)}
        </select>
        <span className="field-help">Hier komt ook het inkomen binnen. Wat er te veel staat gaat naar het spaargeld; die overboeking stel je bij de bank in.</span>
      </label>
      {account && (
        <>
          <div className="field-row">
            <Money label="Maximaal op die rekening" value={max} onChange={setMax} />
            <Money label="Waarschuw als het dreigt te komen onder" value={alarm} onChange={setAlarm} />
          </div>
          <label className="field">
            <span>Dagelijks betalen gaat van</span>
            <select value={dailyAccount} onChange={(e) => setDailyAccount(e.target.value)}>
              <option value="">Nog niet gekoppeld</option>
              {pay.filter(({ place: p }) => p.accountId !== account).map(({ place: p }) => <option key={p.accountId} value={p.accountId!}>{p.name}</option>)}
            </select>
          </label>
          <Money label="Elke dag van het spaargeld daarheen" value={daily} onChange={setDaily} />
          <div className="field-row">
            <Money label="Buffer" value={buffer} onChange={setBuffer} />
            <Money label="Waarschuw onder" value={dailyAlarm} onChange={setDailyAlarm} />
          </div>
        </>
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
        mainAccount: account, mainMax: parseEuro(max), mainAlarm: parseEuro(alarm), dailyAccount: account ? dailyAccount : '', daily: parseEuro(daily), dailyBuffer: parseEuro(buffer), dailyAlarm: parseEuro(dailyAlarm) })} />
    </Sheet>
  )
}
