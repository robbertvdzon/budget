import { categoryMap, reviewed, type State, type Txn } from '../store'
import { amount, day } from '../format'
import { CategoryBadge, showTxn } from '../ui'

/** Eén betaling in een lijst; tikken opent het venster om de categorie te wijzigen. */
export function TxnRow({ s, t, showCategory = true }: { s: State; t: Txn; showCategory?: boolean }) {
  const category = t.cat !== null ? categoryMap(s).get(t.cat) : undefined
  const open = !reviewed(t)
  return (
    <button className="row row-button txn-row" onClick={() => showTxn(t.n)}>
      <CategoryBadge category={category} />
      <span className="row-main">
        <span className="row-title">{t.name}</span>
        <span className="row-sub">
          {day(t.date)}
          {t.detail && ` · ${t.detail}`}
        </span>
        {showCategory && (
          <span className={`row-sub txn-cat${open ? ' is-open' : ''}`}>
            {category ? category.name : 'Geen categorie'}
            {open && (category ? ' · voorstel' : ' · nakijken')}
          </span>
        )}
      </span>
      <span className={`txn-value${t.cents > 0 ? ' is-in' : ''}`}>{amount(t.cents)}</span>
    </button>
  )
}
