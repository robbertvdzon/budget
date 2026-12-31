import { useState } from 'react'
import { extrasDue, isFixed, markNotificationsRead, monthBudget, months, period, review, useStore, type Category, type State } from '../store'
import { addMonths, ago, daysInMonth, euro, monthName, plural, today } from '../format'
import { budgetState, CategoryBadge, go, Icon, Meter, Sheet } from '../ui'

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
  // Een budget is er per maand; jaarbudgetten per categorie bestaan niet meer.
  const yearBudgetOf = (_c: Category) => 0
  const monthly = expense.filter((c) => budgetOf(c) > 0)
  const yearly = expense.filter((c) => yearBudgetOf(c) > 0)
  const loose = expense.filter((c) => budgetOf(c) === 0 && yearBudgetOf(c) === 0 && (data.byCat.get(c.id)?.net ?? 0) !== 0)
    .sort((a, b) => (data.byCat.get(b.id)?.net ?? 0) - (data.byCat.get(a.id)?.net ?? 0))
  const income = s.categories.filter((c) => c.kind === 'INCOME' && data.byCat.get(c.id))

  const net = (c: Category) => data.byCat.get(c.id)?.net ?? 0
  const sum = (list: Category[], value: (c: Category) => number) => list.reduce((total, c) => total + value(c), 0)
  // Vaste lasten worden vanzelf afgeschreven; alleen op de wisselende budgetten valt nog iets te sturen.
  const fixed = monthly.filter((c) => isFixed(s, c))
  const variable = monthly.filter((c) => !isFixed(s, c))
  const fixedBudget = sum(fixed, budgetOf)
  const fixedSpent = sum(fixed, net)
  const totalBudget = sum(monthly, budgetOf)
  const spentBudgeted = sum(monthly, net)
  // Zonder wisselende budgetten gaat het grote getal over alles samen.
  const split = fixed.length > 0 && variable.length > 0
  const heroBudget = split ? totalBudget - fixedBudget : totalBudget
  const heroSpent = split ? spentBudgeted - fixedSpent : spentBudgeted
  // Posten die niet elke maand komen, maken deze maand duurder dan een gewone.
  const extras = monthly.flatMap((c) => extrasDue(s, c.id, month))
  const extraTotal = extras.reduce((total, item) => total + item.cents, 0)
  const spentLoose = loose.reduce((sum, c) => sum + net(c), 0) + data.unknownOut.net
  const spentYearlyThisMonth = yearly.reduce((sum, c) => sum + net(c), 0)
  const totalOut = spentBudgeted + spentLoose + spentYearlyThisMonth
  const [withGifts, setWithGifts] = useState(() => localStorage.getItem('budget.withGifts') === 'true')
  const ownIn = income.reduce((sum, c) => sum - net(c), 0) - data.unknownIn.net
  const totalIn = ownIn + (withGifts ? data.gifts : 0)
  const left = heroBudget - heroSpent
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
            <div className="hero-label">
              {left >= 0 ? (isCurrent ? 'Nog te besteden deze maand' : 'Overgehouden') : 'Over het budget heen'}{split && ', buiten de vaste lasten'}
            </div>
            <div className={`hero-number${left < 0 ? ' is-over' : ''}`}>{euro(Math.abs(left))}</div>
            <Meter spent={heroSpent} budget={heroBudget} warnAt={s.settings.warnAt} marker={marker} />
            <div className="hero-foot">
              <span>{euro(heroSpent)} van {euro(heroBudget)} uitgegeven</span>
              {isCurrent && <span>dag {Number(today().slice(8, 10))} van {daysInMonth(month)}</span>}
            </div>
            {split && (
              <div className="hero-split">
                <div className="hero-line">
                  <span>Vaste lasten</span>
                  <span><strong>{euro(fixedSpent)}</strong> van {euro(fixedBudget)} afgeschreven</span>
                </div>
                <div className="hero-line">
                  <span>Alles samen</span>
                  <span><strong>{euro(spentBudgeted)}</strong> van {euro(totalBudget)}</span>
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="hero-label">Uitgegeven in {monthName(month, false)}</div>
            <div className="hero-number">{euro(totalOut)}</div>
            <p className="muted">Je hebt nog geen budgetten. Stel per categorie in wat je per maand wilt uitgeven; de app houdt het daarna voor je bij.</p>
            <button className="button button-primary" onClick={() => go('#/categorieen')}>Budgetten instellen</button>
          </>
        )}
      </section>

      {progress.open > 0 && (
        <button className="card notice-card" onClick={() => go('#/nakijken')}>
          <span className="notice-icon" aria-hidden="true">🔎</span>
          <span className="row-main">
            <span className="row-title">{plural(progress.open, 'betaling kent', 'betalingen kent')} de app niet</span>
            <span className="row-sub">
              {openThisMonth > 0 ? `${openThisMonth} daarvan in deze maand. Ze tellen bij geen categorie tot je ze indeelt.` : 'In deze maand is alles ingedeeld.'}
            </span>
          </span>
          <Icon name="right" size={18} />
        </button>
      )}

      <a className="card notice-card" href="#/categorieen">
        <span className="notice-icon" aria-hidden="true">🗓️</span>
        <span className="row-main">
          <span className="row-title">
            {monthly.length > 0 ? `Begroot in ${monthName(month, false)}: ${euro(totalBudget)}` : 'Budget per categorie'}
          </span>
          <span className="row-sub">
            {monthly.length === 0 ? 'Per categorie naast elkaar: wat je uitgaf, wat het blijft kosten en wat je ervoor uittrekt.'
              : extraTotal > 0 ? `Daarvan ${euro(extraTotal)} voor wat niet elke maand komt: ${extras.map((item) => item.name).join(', ')}. Bekijk alle categorieën.`
                : 'Een gewone maand: niets dat per kwartaal of per jaar komt. Bekijk alle categorieën.'}
          </span>
        </span>
        <Icon name="right" size={18} />
      </a>

      {variable.length > 0 && (
        <section>
          <h2 className="section-title">{fixed.length > 0 ? 'Wisselende uitgaven' : 'Budgetten'}</h2>
          <div className="card list">
            {variable.map((c) => (
              <BudgetRow key={c.id} s={s} category={c} spent={net(c)} budget={budgetOf(c)} marker={marker} href={link(c)}
                extra={extrasDue(s, c.id, month).map((item) => item.name).join(', ')} />
            ))}
          </div>
        </section>
      )}

      {fixed.length > 0 && (
        <section>
          <h2 className="section-title">Vaste lasten</h2>
          <div className="card list">
            {fixed.map((c) => (
              <BudgetRow key={c.id} s={s} category={c} spent={net(c)} budget={budgetOf(c)} href={link(c)} fixed={isCurrent ? 'now' : 'past'}
                extra={extrasDue(s, c.id, month).map((item) => item.name).join(', ')} />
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
                  <span className="row-title">Nog niet ingedeeld</span>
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
                <span className="row-title">Bijschrijvingen, nog niet ingedeeld</span>
                <span className="row-sub">{plural(data.unknownIn.count, 'betaling', 'betalingen')}</span>
              </span>
              <span className="txn-value is-in">{euro(-data.unknownIn.net)}</span>
            </a>
          )}
          {data.gifts > 0 && (
            <a className="row row-button" href={`#/betalingen?c=gift&m=${month}`}>
              <span className="badge" style={{ width: 36, height: 36, fontSize: 18 }} aria-hidden="true">🎁</span>
              <span className="row-main">
                <span className="row-title">Giften</span>
                <span className="row-sub">{withGifts ? 'Tellen mee in de inkomsten' : 'Tellen niet mee: jullie eigen inkomen staat hierboven'}</span>
              </span>
              <span className={`txn-value${withGifts ? ' is-in' : ' muted'}`}>{euro(data.gifts)}</span>
            </a>
          )}
          {data.gifts > 0 && (
            <label className="row switch-row">
              <span className="row-main"><span className="row-title">Giften meetellen</span></span>
              <input type="checkbox" className="switch" checked={withGifts} onChange={(event) => {
                setWithGifts(event.target.checked)
                localStorage.setItem('budget.withGifts', String(event.target.checked))
              }} />
            </label>
          )}
          <div className="row totals">
            <span>Inkomsten <strong>{euro(totalIn)}</strong></span>
            <span>Uitgaven <strong>{euro(totalOut)}</strong></span>
            <span>{totalIn - totalOut >= 0 ? 'Over' : 'Tekort'} <strong>{euro(Math.abs(totalIn - totalOut))}</strong></span>
          </div>
        </div>
        <a className="card row row-button an-link" href="#/meer/analyse">
          <span className="row-main">
            <span className="row-title">Analyse van het geheel</span>
            <span className="row-sub">Waar gaat het geld heen, hoe verhouden jullie je tot andere huishoudens, en wat levert het meest op?</span>
          </span>
          <Icon name="right" size={18} />
        </a>
        <p className="muted small center">
          {s.demo ? 'Voorbeeldgegevens. ' : ''}Bijgewerkt {ago(s.lastSync)}. Overboekingen tussen eigen rekeningen en sparen tellen niet mee.
        </p>
      </section>

      {showNotices && <Notices s={s} onClose={() => setShowNotices(false)} />}
    </div>
  )
}

function BudgetRow({ s, category, spent, budget, marker, href, extra, fixed }: {
  s: State; category: Category; spent: number; budget: number; marker?: number; href: string; extra?: string
  /** Een categorie met vaste lasten: daar is "bijna op" geen nieuws, alleen eroverheen gaan. */
  fixed?: 'now' | 'past'
}) {
  const state = budgetState(spent, budget, s.settings.warnAt, fixed)
  return (
    <a className="row row-button budget-row" href={href}>
      <CategoryBadge category={category} />
      <span className="row-main">
        <span className="budget-top">
          <span className="row-title">{category.name}</span>
          <span className={`budget-state state-${state.level}`}>
            {state.icon && <Icon name={state.icon} size={14} />}
            {state.text}
          </span>
        </span>
        <Meter spent={spent} budget={budget} warnAt={fixed ? 0 : s.settings.warnAt} marker={fixed ? undefined : marker} />
        <span className="row-sub">{euro(spent)} van {euro(budget)}{fixed ? ' afgeschreven' : ''}{extra && ` · deze maand met ${extra}`}</span>
      </span>
    </a>
  )
}

/** Een melding over een budget opent de categorie op de maand van de melding; oudere meldingen hebben die maand nog niet in hun adres. */
function noticeLink(n: State['notifications'][number]): string {
  if (!n.link) return '#/'
  return n.link.startsWith('#/categorie/') && !n.link.includes('?') ? `${n.link}?m=${n.createdAt.slice(0, 7)}` : n.link
}

function Notices({ s, onClose }: { s: State; onClose: () => void }) {
  return (
    <Sheet title="Meldingen" onClose={onClose}>
      {s.notifications.length === 0 && (
        <p className="muted center">Nog geen meldingen. Je krijgt er een als een budget bijna op is of overschreden wordt.</p>
      )}
      <div className="list">
        {s.notifications.map((n) => (
          <a key={n.id} className="row row-button" href={noticeLink(n)} onClick={onClose}>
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
