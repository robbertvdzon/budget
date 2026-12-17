import { useState } from 'react'
import { deleteCategory, getState, isFixed, saveCategory, showToast, UNKNOWN, type Category, type Kind, type State } from '../store'
import { plural } from '../format'
import { CategoryPicker, Icon, Sheet } from '../ui'

export const kinds: { kind: Kind; title: string; help: string }[] = [
  { kind: 'EXPENSE', title: 'Uitgaven', help: 'Tellen mee in het budget.' },
  { kind: 'INCOME', title: 'Inkomsten', help: 'Wat er binnenkomt.' },
  { kind: 'EXCLUDED', title: 'Telt niet mee', help: 'Verschuivingen, zoals sparen en overboekingen tussen eigen rekeningen.' },
]
const swatches = ['#3d9a50', '#1f9d8b', '#2f8fa8', '#4a6fa5', '#5b7fd6', '#7b61c9', '#9b5fc0', '#c66aa8', '#d1495b', '#e2574c', '#e07a3f', '#d9a400', '#a0703a', '#6b7280']
const emoji = ['🛒', '🏠', '⚡', '🛡️', '📱', '🚗', '🩺', '💇', '👕', '🔨', '🛍️', '🍽️', '🎭', '✈️', '🎁', '💝', '🏛️', '🏦', '💳', '💼', '📦', '💶', '💰', '🔁', '🐖', '🐶', '👶', '🎓', '⚽', '🎾', '🚲', '☕', '🍺', '🌱', '📚', '🎮', '🧹', '🚿', '💊', '🎵']

/** Naam, toelichting, soort, pictogram en kleur van een categorie; ook voor een nieuwe. */
export function CategoryEditor({ s, category, initialKind, onSaved, onClose }: {
  s: State; category: Category | null
  /** De soort waarmee een nieuwe categorie begint. */
  initialKind?: Kind
  /** Krijgt de categorie zoals hij is opgeslagen; handig als het aanmaken een tussenstap is. */
  onSaved?: (category: Category) => void
  onClose: () => void
}) {
  const [name, setName] = useState(category?.name ?? '')
  const [description, setDescription] = useState(category?.description ?? '')
  const [icon, setIcon] = useState(category?.icon ?? (initialKind === 'INCOME' ? '💶' : '📦'))
  const [color, setColor] = useState(category?.color ?? swatches[initialKind === 'INCOME' ? 0 : 4])
  const [kind, setKind] = useState<Kind>(category?.kind ?? initialKind ?? 'EXPENSE')
  const [nature, setNature] = useState<Category['nature']>(category?.nature ?? '')
  const [removing, setRemoving] = useState(false)
  // De restpost vult de app zelf: naam, pictogram en kleur zijn vrij, de soort en het bestaan niet.
  const fixed = category?.sys === UNKNOWN
  const used = category ? s.txns.filter((t) => t.cat === category.id).length : 0
  const save = async () => {
    const result = await saveCategory({
      id: category?.id, name, icon, color, kind, budget: category?.budget ?? null, period: category?.period ?? 'M', description, nature: kind === 'EXPENSE' ? nature : '',
    })
    if (result) {
      showToast(category ? 'Categorie aangepast.' : `Categorie ${name.trim()} toegevoegd.`)
      const saved = getState().categories.find((c) => (category ? c.id === category.id : c.name.toLowerCase() === name.trim().toLowerCase()))
      if (saved) onSaved?.(saved)
      onClose()
    }
  }
  if (removing && category) {
    return (
      <CategoryPicker title={`${category.name} verwijderen`}
        subtitle={<>Naar welke categorie gaan de {plural(used, 'betaling', 'betalingen')} en de regels van {category.name}?</>}
        onPick={async (target) => {
          if (target.id === category.id) return
          if (await deleteCategory(category.id, target.id)) onClose()
        }}
        onClose={() => setRemoving(false)} />
    )
  }
  return (
    <Sheet title={category ? 'Categorie aanpassen' : 'Nieuwe categorie'} onClose={onClose}>
      <label className="field">
        <span>Naam</span>
        <input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoFocus={!category} onKeyDown={(event) => event.key === 'Enter' && name.trim() && save()} />
      </label>
      <label className="field">
        <span>Waar is deze categorie voor? (mag leeg)</span>
        <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={200} rows={3}
          placeholder="Bijvoorbeeld: kleine dingen die in geen enkele andere categorie passen" />
      </label>
      {fixed ? (
        <p className="muted small">
          Hier zet de app alle uitgaven neer die hij niet herkent. Je kunt er een budget voor instellen, maar er niet zelf voor kiezen;
          de categorie loopt leeg naarmate je meer indeelt.
        </p>
      ) : (
        <div className="field">
          <span>Soort</span>
          <div className="segmented">
            {kinds.map((k) => <button key={k.kind} className={kind === k.kind ? 'is-active' : ''} onClick={() => setKind(k.kind)}>{k.title}</button>)}
          </div>
        </div>
      )}
      {!fixed && kind === 'EXPENSE' && (
        <div className="field">
          <span>Vaste lasten of wisselend</span>
          <NatureChoice s={s} category={category} value={nature} onChange={setNature} />
          <span className="field-help">{natureHelp}</span>
        </div>
      )}
      <div className="field">
        <span>Pictogram</span>
        <div className="swatches">
          {emoji.map((e) => <button key={e} className={`swatch swatch-emoji${icon === e ? ' is-active' : ''}`} onClick={() => setIcon(e)} aria-label={`Pictogram ${e}`}>{e}</button>)}
        </div>
      </div>
      <div className="field">
        <span>Kleur</span>
        <div className="swatches">
          {swatches.map((c) => <button key={c} className={`swatch${color === c ? ' is-active' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Kleur ${c}`} />)}
        </div>
      </div>
      <div className="button-row">
        {category && !fixed && (
          <button className="button button-danger" onClick={async () => {
            if (used === 0 && !s.rules.some((r) => r.categoryId === category.id)) {
              if (await deleteCategory(category.id, null)) onClose()
            } else setRemoving(true)
          }}>
            <Icon name="trash" size={16} /> Verwijderen
          </button>
        )}
        <button className="button button-primary" disabled={!name.trim()} onClick={save}>Opslaan</button>
      </div>
    </Sheet>
  )
}

/** De drie keuzes voor "vaste lasten of wisselend"; bij automatisch staat erbij wat de app er nu van maakt. */
export function NatureChoice({ s, category, value, onChange }: { s: State; category: Category | null; value: Category['nature']; onChange: (value: Category['nature']) => void }) {
  const derived = category && isFixed(s, { ...category, nature: '' }) ? 'vaste lasten' : 'wisselend'
  return (
    <>
      <div className="segmented segmented-wide">
        <button className={value === '' ? 'is-active' : ''} onClick={() => onChange('')}>Automatisch</button>
        <button className={value === 'F' ? 'is-active' : ''} onClick={() => onChange('F')}>Vaste lasten</button>
        <button className={value === 'V' ? 'is-active' : ''} onClick={() => onChange('V')}>Wisselend</button>
      </div>
      {category && <span className="field-help">Automatisch maakt hier nu <strong>{derived}</strong> van.</span>}
    </>
  )
}
export const natureHelp = 'Vaste lasten worden vanzelf afgeschreven: de app laat zien wat er al af is en waarschuwt alleen als het meer wordt dan begroot. '
  + 'Bij wisselende uitgaven zie je wat je nog kunt besteden. Automatisch noemt een categorie vast als wat er vast in het budget staat minstens zo groot is als het wisselende bedrag.'

export function NatureSheet({ s, category, onClose }: { s: State; category: Category; onClose: () => void }) {
  return (
    <Sheet title={`${category.name}: vast of wisselend?`} onClose={onClose}>
      <NatureChoice s={s} category={category} value={category.nature} onChange={async (nature) => {
        if (nature === category.nature) return onClose()
        if (await saveCategory({ ...category, nature })) onClose()
      }} />
      <p className="muted small">{natureHelp}</p>
    </Sheet>
  )
}
