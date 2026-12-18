import { useMemo, useState } from 'react'
import { assign, byMerchant, categoryMap, explain, postMap, ruleMatches, saveRule, setMixed, tokens, useStore, type Category, type Txn } from '../store'
import { amount, day, plural } from '../format'
import { CategoryBadge, CategoryPicker, go, Icon, Sheet, showTxn } from '../ui'

/** Eén betaling: wat is het, waarom staat het in deze categorie, en hoe verander je dat (voor één of voor allemaal). */
export function TxnSheet({ n }: { n: number }) {
  const s = useStore()
  const t = s.txns.find((x) => x.n === n)
  const [picking, setPicking] = useState(false)
  const [target, setTarget] = useState<Category | null>(null)
  const [showRaw, setShowRaw] = useState(false)
  if (!t) return null
  const category = t.cat !== null ? categoryMap(s).get(t.cat) : undefined
  const post = t.post !== null ? postMap(s).get(t.post) : undefined
  const account = s.accounts.find((a) => a.id === t.acc)
  const siblings = byMerchant(s).get(t.key) ?? [t]
  const mixed = s.mixed.has(t.key)
  const close = () => showTxn(null)

  if (picking) {
    return (
      <CategoryPicker title="Kies een categorie" subtitle={<>{t.name} · {amount(t.cents)}</>} current={t.src === 'N' ? null : t.cat}
        suggested={t.cat !== null && t.src === 'S' ? [t.cat] : []}
        incoming={t.cents > 0}
        onPick={(c) => {
          setPicking(false)
          setTarget(c)
        }}
        onClose={() => setPicking(false)} />
    )
  }
  if (target) return <Scope t={t} target={target} siblings={siblings} mixed={mixed} onBack={() => setTarget(null)} onDone={close} />

  return (
    <Sheet title={t.name} onClose={close}>
      <div className="txn-hero">
        <div className={`txn-amount${t.cents > 0 ? ' is-in' : ''}`}>{amount(t.cents)}</div>
        <div className="muted">{day(t.date)} · {account?.label || account?.name || 'rekening'}</div>
        {t.detail && <div className="txn-detail">{t.detail}</div>}
      </div>

      <button className="row row-button" onClick={() => setPicking(true)}>
        <CategoryBadge category={category} />
        <span className="row-main">
          <span className="row-title">{category?.name ?? 'Nog niet ingedeeld'}</span>
          <span className="row-sub">{t.src === 'N' ? 'De app herkent dit niet. Tik om een categorie te kiezen.' : explain(s, t)}</span>
        </span>
        <span className="link">{t.src === 'N' ? 'Kies' : 'Wijzig'}</span>
      </button>
      {post && (
        <button className="row row-button" onClick={() => {
          close()
          go(`#/post/${post.id}`)
        }}>
          <span className="row-main">
            <span className="row-title">Post: {post.type === 'O' ? 'Overig' : post.name}</span>
            <span className="row-sub">Bekijk de post, zijn regels en het budget ervoor</span>
          </span>
          <Icon name="right" size={18} />
        </button>
      )}
      {t.src === 'M' && (
        <button className="button button-block" onClick={async () => {
          await assign([{ txns: [t.n], categoryId: null }], [], 'Eigen keuze gewist.')
        }}>
          Eigen keuze wissen
        </button>
      )}

      <div className="sheet-section">
        <button className="row row-button" onClick={() => {
          close()
          go(`#/betalingen?t=${encodeURIComponent(t.key)}`)
        }}>
          <span className="row-main">
            <span className="row-title">Alle betalingen van {t.name}</span>
            <span className="row-sub">{plural(siblings.length, 'betaling', 'betalingen')}</span>
          </span>
          <Icon name="right" size={18} />
        </button>
        <label className="row switch-row">
          <span className="row-main">
            <span className="row-title">Wisselend</span>
            <span className="row-sub">De naam zegt niets over het doel (Tikkie, PayPal, een persoon). Je deelt dan elke betaling apart in.</span>
          </span>
          <input type="checkbox" className="switch" checked={mixed} onChange={(event) => setMixed(t.key, event.target.checked)} />
        </label>
        <button className="row row-button" onClick={() => setShowRaw(!showRaw)}>
          <span className="row-main"><span className="row-title">Volledige omschrijving van de bank</span></span>
          <Icon name={showRaw ? 'down' : 'right'} size={18} />
        </button>
        {showRaw && <p className="raw">{t.desc.replace(/\s+/g, ' ')}</p>}
      </div>
    </Sheet>
  )
}

/** Na het kiezen van een categorie: geldt dit voor deze ene betaling, of voor alles van deze tegenpartij? */
function Scope({ t, target, siblings, mixed, onBack, onDone }: {
  t: Txn
  target: Category
  siblings: Txn[]
  mixed: boolean
  onBack: () => void
  onDone: () => void
}) {
  const s = useStore()
  const suggestion = useMemo(() => {
    const words = tokens(t)
    if (t.detail && t.detail.length <= 24 && words.length > 0) return t.detail
    return words.sort((a, b) => b.length - a.length)[0] ?? ''
  }, [t])
  const [text, setText] = useState(suggestion)
  const draft = { categoryId: target.id, merchantKey: t.key, contains: text.trim(), direction: '' as const, amountMin: null, amountMax: null }
  const withText = text.trim().length >= 3 ? siblings.filter((x) => ruleMatches(draft, x, s.mixed)).length : 0
  const label = `${target.icon} ${target.name}`

  return (
    <Sheet title={`${t.name} → ${target.name}`} onClose={onBack}>
      <p className="sheet-sub">Voor welke betalingen geldt dit?</p>
      <div className="choices">
        {(mixed ? ['one', 'all'] : ['all', 'one']).map((which, index) => (which === 'one' ? (
          <button key={which} className={`choice${index === 0 ? ' choice-first' : ''}`} onClick={async () => {
            if (await assign([{ txns: [t.n], categoryId: target.id }], [], `Deze betaling → ${label}.`)) onDone()
          }}>
            <strong>Alleen deze betaling</strong>
            <span>{amount(t.cents)} op {day(t.date)}</span>
          </button>
        ) : (
          <button key={which} className={`choice${index === 0 ? ' choice-first' : ''}`} onClick={async () => {
            if (await assign([{ merchantKey: t.key, categoryId: target.id }], [], `${t.name} → ${label}. Geldt ook voor nieuwe betalingen.`)) onDone()
          }}>
            <strong>Alles van {t.name}</strong>
            <span>
              {plural(siblings.length, 'betaling', 'betalingen')}, en alle nieuwe.
              {mixed && ' De tegenpartij is daarna niet meer wisselend.'}
            </span>
          </button>
        )))}
        <div className="choice choice-form">
          <strong>Alles van {t.name} met deze tekst</strong>
          <input value={text} onChange={(event) => setText(event.target.value)} placeholder="bijvoorbeeld een kenteken of polisnummer"
            aria-label="Tekst in de omschrijving" />
          <span>{text.trim().length < 3 ? 'Vul minstens drie tekens in.' : `${plural(withText, 'betaling', 'betalingen')} nu, en alle nieuwe met deze tekst.`}</span>
          <button className="button button-primary" disabled={withText === 0} onClick={async () => {
            if (await saveRule(draft, `${t.name} met ‘${text.trim()}’ → ${label}.`)) onDone()
          }}>
            Regel maken
          </button>
        </div>
      </div>
    </Sheet>
  )
}
