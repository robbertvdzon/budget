import { useEffect, useState } from 'react'
import { api } from '../api'
import { addMonths, monthName } from '../format'
import { showToast, type State } from '../store'
import { Icon, PageHeader, Sheet } from '../ui'

interface MailStatus {
  configured: boolean
  settings: { on: boolean; to: string[]; watch: number[] }
  people: string[]
  addresses: Record<string, string>
  month: string
  lastSent: string | null
  lastError: string | null
}

/** De maandmail: aan of uit, naar wie, hoe hij eruitziet en een testmail naar jezelf. */
export function MailPage({ s }: { s: State }) {
  const [status, setStatus] = useState<MailStatus | null>(null)
  const [month, setMonth] = useState('')
  const [mail, setMail] = useState<{ subject: string; html: string } | null>(null)
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    api<MailStatus>('/mail').then((next) => {
      setStatus(next)
      setMonth(addMonths(next.month, 1))
    }, (e: Error) => setError(e.message))
  }, [])
  useEffect(() => {
    if (!month) return
    let current = true
    setMail(null)
    api<{ subject: string; html: string }>(`/mail/preview?month=${month}`).then((m) => current && setMail(m), (e: Error) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [month, version])
  const run = async (action: () => Promise<void>) => {
    setWorking(true)
    try {
      await action()
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Dat lukte niet.', { error: true })
    } finally {
      setWorking(false)
    }
  }
  const save = (on: boolean, to: string[]) => run(async () => setStatus(await api<MailStatus>('/mail', { on, to })))
  const watch = (ids: number[]) => run(async () => {
    setStatus(await api<MailStatus>('/mail', { on: status!.settings.on, to: status!.settings.to, watch: ids }))
    setVersion((v) => v + 1)
  })
  if (!status) return <div className="page"><PageHeader title="Maandmail" backTo="#/meer" /><p className={error ? 'error' : 'muted'}>{error || 'Even geduld…'}</p></div>
  const { on, to } = status.settings
  return (
    <div className="page">
      <PageHeader title="Maandmail" backTo="#/meer" />
      <p className="muted">Op de 3e van de maand om half negen: liggen jullie op schema, en wat gaven jullie uit. Tussendoor komt er alleen een mail, en een melding op je telefoon, als er iets moet gebeuren.</p>
      {!status.configured && <p className="card small">De mailserver is nog niet ingesteld. Het voorbeeld hieronder werkt al wel; versturen kan zodra de gegevens van de mailserver in de instellingen van de server staan.</p>}
      {status.lastError && <p className="card small error">De laatste keer ging het mis: {status.lastError}</p>}
      <div className="card list">
        {status.people.map((person) => (
          <div key={person} className="row switch-row">
            <span className="row-main">
              <span className="row-title">{status.addresses[person] ?? person}</span>
              {(status.addresses[person] ?? person) !== person && <span className="row-sub">In plaats van {person}</span>}
            </span>
            <button className="icon-button" aria-label={`Mailadres van ${person} wijzigen`} disabled={working} onClick={() => setEditing(person)}><Icon name="edit" size={18} /></button>
            <input type="checkbox" className="switch" aria-label={`Mail naar ${status.addresses[person] ?? person}`} checked={to.includes(person)} disabled={working} onChange={(e) => {
              const next = e.target.checked ? [...to, person] : to.filter((p) => p !== person)
              void save(on && next.length > 0, next)
            }} />
          </div>
        ))}
        <label className="row switch-row">
          <span className="row-main">
            <span className="row-title wrap">Mails versturen</span>
            <span className="row-sub">{to.length === 0 ? 'Kies eerst hierboven naar wie.' : status.lastSent ? `Laatst verstuurd op ${new Date(status.lastSent).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' })}.` : 'Nog niet verstuurd.'}</span>
          </span>
          <input type="checkbox" className="switch" checked={on} disabled={working || (!on && (!status.configured || to.length === 0))} onChange={(e) => void save(e.target.checked, to)} />
        </label>
      </div>

      <details className="card stack bc-table">
        <summary>Uitgaven bovenaan in de mail ({status.settings.watch.length})</summary>
        <div>
          {s.categories.filter((c) => c.kind === 'EXPENSE').map((c) => (
            <label key={c.id} className="row switch-row">
              <span className="row-main"><span className="row-title wrap">{c.icon} {c.name}</span></span>
              <input type="checkbox" className="switch" checked={status.settings.watch.includes(c.id)} disabled={working}
                onChange={(e) => void watch(e.target.checked ? [...status.settings.watch, c.id] : status.settings.watch.filter((id) => id !== c.id))} />
            </label>
          ))}
        </div>
      </details>

      <h2 className="section-title">Voorbeeld en test</h2>
      <div className="card stack">
        <label className="field">
          <span>Maand</span>
          <select value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value={addMonths(status.month, 1)}>Deze maand tot nu toe ({monthName(addMonths(status.month, 1), false)})</option>
            {Array.from({ length: 12 }, (_, i) => addMonths(status.month, -i)).map((m, i) => <option key={m} value={m}>{i === 0 ? `Vorige maand (${monthName(m)})` : monthName(m)}</option>)}
          </select>
          <span className="field-help">De echte maandmail gaat altijd over de vorige maand. Deze maand wordt vergeleken met hoe ver jullie vandaag horen te zijn.</span>
        </label>
        <div className="button-row button-row-left">
          <button className="button button-primary" disabled={working || !status.configured} onClick={() => run(async () => {
            const sent = await api<{ to: string }>('/mail/test', { month })
            showToast(`Testmail verstuurd naar ${sent.to}.`)
          })}>
            {working ? 'Even geduld…' : 'Stuur mij een testmail'}
          </button>
        </div>
        <p className="muted small">Een testmail gaat alleen naar jou, op het adres dat hierboven staat.</p>
      </div>
      {error && <p className="error">{error}</p>}
      {mail ? <iframe className="mail-preview" title={mail.subject} sandbox="allow-same-origin allow-top-navigation-by-user-activation" srcDoc={mail.html} /> : !error && <p className="muted">Het voorbeeld wordt gemaakt…</p>}
      {editing && (
        <AddressSheet person={editing} address={status.addresses[editing] ?? editing} working={working} onClose={() => setEditing(null)}
          onSave={(address) => run(async () => {
            setStatus(await api<MailStatus>('/mail/address', { person: editing, address }))
            setEditing(null)
          })} />
      )}
    </div>
  )
}

function AddressSheet({ person, address, working, onClose, onSave }: { person: string; address: string; working: boolean; onClose: () => void; onSave: (address: string) => Promise<void> }) {
  const [value, setValue] = useState(address)
  return (
    <Sheet title="Mailadres" onClose={onClose}>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault()
        void onSave(value)
      }}>
        <label className="field">
          <span>Stuur de maandmail naar</span>
          <input type="email" value={value} maxLength={200} autoComplete="email" onChange={(e) => setValue(e.target.value)} placeholder={person} />
          <span className="field-help">Inloggen blijft met {person}. Leeg laten stuurt de mail daarheen.</span>
        </label>
        <div className="button-row"><button type="submit" className="button button-primary" disabled={working}>Opslaan</button></div>
      </form>
    </Sheet>
  )
}
