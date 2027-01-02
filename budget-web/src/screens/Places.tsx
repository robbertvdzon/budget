import { useEffect, useState } from 'react'
import { api } from '../api'
import { parseEuro } from '../format'
import { grandTotal, groupPlaces, KINDS, type Kind, type Place } from '../places'
import { showToast, updateAccount, type State } from '../store'
import { Icon, PageHeader, Sheet } from '../ui'
import { Buttons, fine, Money, text, whole, type Plan } from './Plan'

type Account = State['accounts'][number]
type Save = (path: string, body?: unknown, method?: string) => Promise<boolean>
const percentText = (rate: number) => `${rate.toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
const dayMonth = (date: string) => new Date(date).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' })

/** Alles wat jullie hebben: betaalrekeningen, spaargeld, en beleggingen met pensioen, elk met een totaal. */
export function PlacesPage({ s }: { s: State }) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [error, setError] = useState('')
  const [place, setPlace] = useState<Place | 'new' | null>(null)
  useEffect(() => {
    api<Plan>('/plan').then(setPlan, (e: Error) => setError(e.message))
  }, [s.rev])
  const save: Save = async (path, body, method) => {
    try {
      setPlan(await api<Plan>(path, body, method))
      setPlace(null)
      return true
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Dat lukte niet.', { error: true })
      return false
    }
  }
  if (!plan) return <div className="page"><PageHeader title="Ons geld" backTo="#/meer" /><p className={error ? 'error' : 'muted'}>{error || 'Even geduld…'}</p></div>
  // De app kent een rekening onder het begin van haar id; de vooruitblik onder het hele id.
  const accountOf = (p: Place) => (p.accountId ? s.accounts.find((a) => p.accountId!.startsWith(a.id)) : undefined)
  const groups = groupPlaces(plan.places)
  const details = (p: Place, yearly: number | null) => {
    const iban = accountOf(p)?.iban
    return [
      iban && `…${iban.slice(-4)}`,
      p.kind === 'PENSION' || p.kind === 'INVEST' ? KINDS[p.kind] : '',
      p.rate !== null && `${percentText(p.rate)} rente${yearly ? `, ${whole(yearly)} per jaar` : ''}`,
      p.balanceOn && (p.accountId ? '' : `stand van ${dayMonth(p.balanceOn)}`),
    ].filter(Boolean).join(' · ')
  }
  return (
    <div className="page">
      <PageHeader title="Ons geld" backTo="#/meer" />
      <div className="card list">
        {groups.filter((g) => g.counts).map((g) => <div key={g.title} className="row"><span className="row-main"><span className="row-title wrap">{g.title}</span></span><span className="txn-value">{whole(g.total)}</span></div>)}
        <div className="row"><span className="row-main"><strong>Samen</strong></span><strong className="txn-value">{whole(grandTotal(groups))}</strong></div>
      </div>

      {groups.map((g) => (
        <section key={g.title} className="stack">
          <h2 className="section-title">{g.title}</h2>
          <div className="card list">
            {g.items.map(({ place: p, yearly }) => (
              <button key={p.accountId ?? p.id} className="row row-button" onClick={() => setPlace(p)}>
                <span className="row-main"><span className="row-title wrap">{p.name}</span><span className="row-sub">{details(p, yearly)}</span></span>
                <span className="txn-value">{p.balance === null ? '–' : whole(p.balance)}</span>
                <Icon name="right" size={18} />
              </button>
            ))}
          </div>
          <p className="muted small">{g.parts.length > 0 && `${g.parts.map((x) => `${KINDS[x.kind]} ${whole(x.total)}`).join(', ')}. `}{g.note}</p>
        </section>
      ))}

      <div className="card list">
        <button className="row row-button" onClick={() => setPlace('new')}><span className="menu-icon"><Icon name="plus" /></span><span className="row-main"><span className="row-title">Zelf een rekening toevoegen</span><span className="row-sub">Voor een rekening zonder koppeling, zoals beleggingen of pensioen</span></span></button>
        <a className="row row-button" href="#/meer/rekeningen"><span className="menu-icon"><Icon name="card" /></span><span className="row-main"><span className="row-title">Een bank koppelen</span><span className="row-sub">Of toestemming vernieuwen, bij Rekeningen</span></span><Icon name="right" size={18} /></a>
      </div>
      <p className="muted small">Tik op een rekening om hem een eigen naam te geven of te kiezen waar het geld voor is.</p>

      {place && <PlaceSheet place={place === 'new' ? null : place} account={place === 'new' ? undefined : accountOf(place)} onClose={() => setPlace(null)} save={save} />}
    </div>
  )
}

function PlaceSheet({ place, account, onClose, save }: { place: Place | null; account?: Account; onClose: () => void; save: Save }) {
  const linked = !!place?.accountId
  const [name, setName] = useState(account ? account.label : place?.name ?? '')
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
      {account && <label className="field"><span>Eigen naam</span><input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="Bijvoorbeeld Vaste lasten" /><span className="field-help">Bij de bank: {[account.name, account.iban].filter(Boolean).join(' · ')}</span></label>}
      {!linked && <label className="field"><span>Naam</span><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Beleggingsrekening" /></label>}
      {!linked && <Money label="Wat staat er nu?" value={balance} onChange={setBalance} help={place?.balanceOn ? `${place.reportAccount ? 'Stand van' : 'Laatst ingevuld op'} ${new Date(place.balanceOn).toLocaleDateString('nl-NL')}.${place.reportAccount ? ' Een nieuwer kwartaalrapport past dit vanzelf aan.' : ''}` : undefined} />}
      {place?.reportAccount && <p className="small"><a className="link" href="#/meer/beleggingen">Waarde, inleg en rendement per kwartaal</a><br /><span className="muted">Verwijder je deze rekening, dan gaan de ingelezen rapporten ook weg.</span></p>}
      <label className="field">
        <span>Waar is het geld voor?</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{(Object.keys(KINDS) as Kind[]).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}</select>
        <span className="field-help">Beleggingen en pensioen tellen niet mee in de Vooruitblik.</span>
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
        onSave={async () => {
          const saved = await save('/plan/places', { id: place?.id ?? 0, accountId: place?.accountId ?? null, name, kind, balance: linked ? null : parseEuro(balance),
            rate: withRate ? parseEuro(rate) : null, rateLimit: withRate ? parseEuro(limit) : null, rateUntil: withRate && until ? until : null, rateAfter: withRate ? parseEuro(after) : null })
          if (saved && account && name.trim() !== account.label) await updateAccount(account.id, name.trim(), account.included)
        }}
        onDelete={place && !linked ? async () => { await save(`/plan/places/${place.id}`, undefined, 'DELETE') } : undefined} />
    </Sheet>
  )
}
