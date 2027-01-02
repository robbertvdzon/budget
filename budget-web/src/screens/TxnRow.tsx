import { categoryMap, isOpen, type State, type Txn } from '../store'
import { amount, euro, day } from '../format'
import { CategoryBadge, showTxn } from '../ui'

/** Eén betaling in een lijst; tikken opent het venster om de categorie te wijzigen. */
export function TxnRow({ s, t, showCategory = true }: { s: State; t: Txn; showCategory?: boolean }) {
  const category = t.cat !== null ? categoryMap(s).get(t.cat) : undefined
  const open = isOpen(t)
  return (
    <button className="row row-button txn-row" onClick={() => showTxn(t.n)}>
      <CategoryBadge category={category} />
      <span className="row-main">
        <span className="row-title">{t.name}</span>
        <span className="row-sub">
          {day(t.date)}
          {t.pending && <> · <span className="pending">in behandeling</span></>}
          {t.detail && ` · ${t.detail}`}
          {t.gift > 0 && ` · 🎁 ${euro(t.gift)} gift`}
        </span>
        {showCategory && (
          <span className={`row-sub txn-cat${open ? ' is-open' : ''}`}>
            {category ? category.name : 'Nog niet ingedeeld'}
          </span>
        )}
      </span>
      <span className={`txn-value${t.cents + t.gift > 0 ? ' is-in' : ''}`}>{amount(t.cents + t.gift)}</span>
    </button>
  )
}
