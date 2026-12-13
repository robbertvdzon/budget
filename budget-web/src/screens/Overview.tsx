import { useState } from 'react'
import { itemsDue, markNotificationsRead, monthBudget, months, period, review, useStore, yearBudget, type Category, type State } from '../store'
import { addMonths, ago, daysInMonth, euro, monthName, plural, today } from '../format'
import { budgetLevel, CategoryBadge, go, Icon, Meter, Sheet } from '../ui'

export function Overview({ month }: { month: string }) {
  const s = useStore()
  const [showNotices, setShowNotices] = useState(false)
  const current = today().slice(0, 7)
  const isCurrent = month === current
  const data = period(s, month)
  const year = period(s, month.slice(0, 4), month)
  const available = months(s)
  const oldest = available.at(-1) ?? current
  const progress = review(s)
  const marker = isCurrent ? Number(today().slice(8, 10)) / daysInMonth(month) : undefined

  const expense = s.categories.filter((c) => c.kind === 'EXPENSE')
  // Het budget van deze maand: het maandbedrag plus de posten die in deze maand vallen.
  const budgetOf = (c: Category) => monthBudget(s, c, month)
  const yearBudgetOf = (c: Category) => yearBudget(s, c, month.slice(0, 4))
  const monthly = expense.filter((c) => budgetOf(c) > 0)
  const yearly = expense.filter((c) => yearBudgetOf(c) > 0)
  const loose = expense.filter((c) => budgetOf(c) === 0 && yearBudgetOf(c) === 0 && (data.byCat.get(c.id)?.net ?? 0) !== 0)
    .sort((a, b) => (data.byCat.get(b.id)?.net ?? 0) - (data.byCat.get(a.id)?.net ?? 0))
  const income = s.categories.filter((c) => c.kind === 'INCOME' && data.byCat.get(c.id))

  const net = (c: Category) => data.byCat.get(c.id)?.net ?? 0
  const totalBudget = monthly.reduce((sum, c) => sum + budgetOf(c), 0)
  const spentBudgeted = monthly.reduce((sum, c) => sum + net(c), 0)
  const spentLoose = loose.reduce((sum, c) => sum + net(c), 0) + data.unknownOut.net
  const spentYearlyThisMonth = yearly.reduce((sum, c) => sum + net(c), 0)
  const totalOut = spentBudgeted + spentLoose + spentYearlyThisMonth
  const totalIn = income.reduce((sum, c) => sum - net(c), 0) - data.unknownIn.net
  const left = totalBudget - spentBudgeted
  const unread = s.notifications.filter((n) => n.id > s.readUpTo).length
  const openThisMonth = [...data.byCat.values()].reduce((sum, b) => sum + b.open, 0) + data.unknownOut.open + data.unknownIn.open
  const link = (c: Category) => `#/categorie/${c.id}?m=${month}`

  return (
    <div className="page">
      <header className="page-header">
        <h1>Overzicht</h1>
        <div className="page-actions">
          <button className="icon-button" aria-label={unread ? `Meldingen, ${unread} nieuw` : 'Meldingen'} onClick={() => {
            setShowNotices(true)
            markNotificationsRead()
          }}>
            <Icon name="bell" />
            {unread > 0 && <span className="dot" />}
          </button>
        </div>
      </header>

      <div className="month-switch">
        <button className="icon-button" aria-label="Vorige maand" disabled={month <= oldest} onClick={() => go(`#/?m=${addMonths(month, -1)}`, true)}>
          <Icon name="left" />
        </button>
        <strong>{monthName(month)}</strong>
        <button className="icon-button" aria-label="Volgende maand" disabled={month >= current} onClick={() => go(`#/?m=${addMonths(month, 1)}`, true)}>
          <Icon name="right" />
        </button>
      </div>

      <section className="card hero">
        {monthly.length > 0 ? (
          <>
            <div className="hero-label">{left >= 0 ? (isCurrent ? 'Nog te besteden deze maand' : 'Overgehouden') : 'Over het maandbudget heen'}</div>
            <div className={`hero-number${left < 0 ? ' is-over' : ''}`}>{euro(Math.abs(left))}</div>
            <Meter spent={spentBudgeted} budget={totalBudget} warnAt={s.settings.warnAt} marker={marker} />
            <div className="hero-foot">
              <span>{euro(spentBudgeted)} van {euro(totalBudget)} uitgegeven</span>
              {isCurrent && <span>dag {Number(today().slice(8, 10))} van {daysInMonth(month)}</span>}
            </div>
          </>
        ) : (
          <>
            <div className="hero-label">Uitgegeven in {monthName(month, false)}</div>
            <div className="hero-number">{euro(totalOut)}</div>
            <p className="muted">Je hebt nog geen budgetten. Stel per categorie in wat je per maand wilt uitgeven; de app houdt het daarna voor je bij.</p>
            <button className="button button-primary" onClick={() => go('#/meer/budgetten')}>Budgetten instellen</button>
          </>
        )}
      </section>

      {progress.open > 0 && (
        <button className="card notice-card" onClick={() => go('#/nakijken')}>
          <span className="notice-icon" aria-hidden="true">🔎</span>
          <span className="row-main">
            <span className="row-title">{plural(progress.open, 'betaling kent', 'betalingen kent')} de app niet</span>
            <span className="row-sub">
              {openThisMonth > 0 ? `${openThisMonth} daarvan in deze maand. Ze staan bij Nog te beoordelen tot je ze indeelt.` : 'In deze maand is alles ingedeeld.'}
            </span>
          </span>
          <Icon name="right" size={18} />
        </button>
      )}

      <a className="card notice-card" href={`#/jaar?j=${month.slice(0, 4)}`}>
        <span className="notice-icon" aria-hidden="true">🗓️</span>
        <span className="row-main">
          <span className="row-title">Jaaroverzicht {month.slice(0, 4)}</span>
          <span className="row-sub">Welke maanden duurder zijn, met vakanties en kosten per kwartaal of jaar.</span>
        </span>
        <Icon name="right" size={18} />
      </a>

      {monthly.length > 0 && (
        <section>
          <h2 className="section-title">Budgetten</h2>
          <div className="card list">
            {monthly.map((c) => (
              <BudgetRow key={c.id} s={s} category={c} spent={net(c)} budget={budgetOf(c)} marker={marker} href={link(c)}
                extra={itemsDue(s, c.id, month).filter((item) => item.every !== 1).map((item) => item.name).join(', ')} />
            ))}
          </div>
        </section>
      )}

      {yearly.length > 0 && (
        <section>
          <h2 className="section-title">Jaarbudgetten {month.slice(0, 4)}</h2>
          <div className="card list">
            {yearly.map((c) => (
              <BudgetRow key={c.id} s={s} category={c} spent={year.byCat.get(c.id)?.net ?? 0} budget={yearBudgetOf(c)} href={link(c)}
                marker={isCurrent ? (Number(month.slice(5, 7)) - 1 + (marker ?? 1)) / 12 : undefined} />
            ))}
          </div>
        </section>
      )}

      {(loose.length > 0 || data.unknownOut.count > 0) && (
        <section>
          <h2 className="section-title">{monthly.length > 0 ? 'Zonder budget' : 'Uitgaven'}</h2>
          <div className="card list">
            {loose.map((c) => (
              <a key={c.id} className="row row-button" href={link(c)}>
                <CategoryBadge category={c} />
                <span className="row-main"><span className="row-title">{c.name}</span></span>
                <span className="txn-value">{euro(net(c))}</span>
              </a>
            ))}
            {data.unknownOut.count > 0 && (
              <a className="row row-button" href={`#/betalingen?c=open&m=${month}`}>
                <CategoryBadge category={undefined} />
                <span className="row-main">
                  <span className="row-title">Nog te beoordelen</span>
                  <span className="row-sub">{plural(data.unknownOut.count, 'betaling', 'betalingen')}</span>
                </span>
                <span className="txn-value">{euro(data.unknownOut.net)}</span>
              </a>
            )}
          </div>
        </section>
      )}

      <section>
        <h2 className="section-title">In en uit</h2>
        <div className="card list">
          {income.map((c) => (
            <a key={c.id} className="row row-button" href={link(c)}>
              <CategoryBadge category={c} />
              <span className="row-main"><span className="row-title">{c.name}</span></span>
              <span className="txn-value is-in">{euro(-net(c))}</span>
            </a>
          ))}
          {data.unknownIn.count > 0 && (
            <a className="row row-button" href={`#/betalingen?c=open&m=${month}`}>
              <CategoryBadge category={undefined} />
              <span className="row-main">
                <span className="row-title">Bijschrijvingen, nog te beoordelen</span>
                <span className="row-sub">{plural(data.unknownIn.count, 'betaling', 'betalingen')}</span>
              </span>
              <span className="txn-value is-in">{euro(-data.unknownIn.net)}</span>
            </a>
          )}
          <div className="row totals">
            <span>Inkomsten <strong>{euro(totalIn)}</strong></span>
            <span>Uitgaven <strong>{euro(totalOut)}</strong></span>
            <span>{totalIn - totalOut >= 0 ? 'Over' : 'Tekort'} <strong>{euro(Math.abs(totalIn - totalOut))}</strong></span>
          </div>
        </div>
        <p className="muted small center">
          {s.demo ? 'Voorbeeldgegevens. ' : ''}Bijgewerkt {ago(s.lastSync)}. Overboekingen tussen eigen rekeningen en sparen tellen niet mee.
        </p>
      </section>

      {showNotices && <Notices s={s} onClose={() => setShowNotices(false)} />}
    </div>
  )
}

function BudgetRow({ s, category, spent, budget, marker, href, extra }: {
  s: State; category: Category; spent: number; budget: number; marker?: number; href: string; extra?: string
}) {
  const level = budgetLevel(spent, budget, s.settings.warnAt)
  const left = budget - spent
  return (
    <a className="row row-button budget-row" href={href}>
      <CategoryBadge category={category} />
      <span className="row-main">
        <span className="budget-top">
          <span className="row-title">{category.name}</span>
          <span className={`budget-state state-${level}`}>
            {level === 'over' && <><Icon name="warn" size={14} /> {euro(-left)} te veel</>}
            {level === 'warn' && <><Icon name="warn" size={14} /> nog {euro(left)}</>}
            {level === 'ok' && <>nog {euro(left)}</>}
          </span>
        </span>
        <Meter spent={spent} budget={budget} warnAt={s.settings.warnAt} marker={marker} />
        <span className="row-sub">{euro(spent)} van {euro(budget)}{extra && ` · deze maand met ${extra}`}</span>
      </span>
    </a>
  )
}

function Notices({ s, onClose }: { s: State; onClose: () => void }) {
  return (
    <Sheet title="Meldingen" onClose={onClose}>
      {s.notifications.length === 0 && (
        <p className="muted center">Nog geen meldingen. Je krijgt er een als een budget bijna op is of overschreden wordt.</p>
      )}
      <div className="list">
        {s.notifications.map((n) => (
          <a key={n.id} className="row row-button" href={n.link || '#/'} onClick={onClose}>
            <span className="notice-icon" aria-hidden="true">{n.kind === 'OVER' ? '🚨' : n.kind === 'WARN' ? '⚠️' : '🔎'}</span>
            <span className="row-main">
              <span className="row-title">{n.title}</span>
              <span className="row-sub">{n.body}</span>
              <span className="row-sub">{ago(n.createdAt)}</span>
            </span>
          </a>
        ))}
      </div>
      <button className="button button-block" onClick={() => {
        onClose()
        go('#/meer/meldingen')
      }}>
        Meldingen instellen
      </button>
    </Sheet>
  )
}
