import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '@/shared/atlas/Icon'
import { change, createList, LibraryFailure, type Group } from './client'
import type { Place } from './selection'

export type Mode = '목록 만들기' | '장소 추가' | '메모' | '저장한 목록' | '메뉴 추가'
export function Editor({ mode, groups, place, close, refresh }: {
  mode: Mode; groups: Group[]; place?: Place; close: () => void; refresh: () => void
}) {
  const inline = mode === '메모' || mode === '저장한 목록'
  const panel = useRef<HTMLElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    if (inline) {
      panel.current?.focus({ preventScroll: true })
      panel.current?.scrollIntoView({ block: 'nearest' })
      return
    }
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [inline])
  useEffect(() => {
    function protect(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    if (dirty) window.addEventListener('beforeunload', protect)
    return () => {
      window.removeEventListener('beforeunload', protect)
    }
  }, [dirty])
  function dismiss() {
    if (!busy && (!dirty || window.confirm('입력한 내용을 버릴까요?'))) close()
  }
  async function run(action: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    try {
      await action()
      refresh()
      close()
    } catch (e) {
      setError(e instanceof LibraryFailure ? e.message : '저장하지 못했습니다. 입력 내용을 확인해 주세요.')
    } finally { setBusy(false) }
  }
  async function submit(data: FormData) {
    const value = (key: string) => String(data.get(key) ?? '').trim()
    const name = value('name')
    if (mode === '목록 만들기') return createList(name)
    if (mode === '장소 추가') {
      const lat = value('latitude'), lng = value('longitude')
      if (Boolean(lat) !== Boolean(lng)) throw new Error()
      return change(groups.find(g => g.collectionId === value('group'))!, {
        kind: 'save', items: [{ name, category: value('category') || undefined, address: value('address') || undefined,
          location: lat ? { latitude: Number(lat), longitude: Number(lng) } : undefined }],
      })
    }
    if (!place) return
    if (mode === '메뉴 추가') return change(place.groups[0]!, { kind: 'confirm-menu', placeId: place.id, label: name,
      ...(value('price') ? { priceKrw: Number(value('price')) } : {}) })
    return change(place.groups[0]!, { kind: 'edit', placeId: place.id, expectedPlaceRevision: place.privateRevision,
      name: place.name, note: value('note') || null, address: place.address ?? null,
      category: place.category ?? null, location: place.location ?? null })
  }
  let fields: ReactNode
  if (mode === '메모' && place) fields = <>
    {place.importedNotes?.map((note, index) => <details key={index}>
      <summary>{note.provider === 'naver' ? '네이버' : 'Google'} {note.kind === 'note' ? '메모' : '댓글'}</summary>
      <p className="text">{note.text}</p></details>)}
    {place.privateRevision ? <label>내 메모<textarea name="note" defaultValue={place.note ?? ''} maxLength={4000} rows={6} /></label>
      : <p className="text">{place.note ?? '작성한 메모가 없습니다.'}</p>}
  </>
  else if (mode === '저장한 목록' && place) fields = groups.map(group => {
    const included = place.groups.includes(group)
    return <button type="button" className="row" key={group.collectionId} aria-pressed={included}
      onClick={() => run(async () => {
        const result = await change(group, { kind: included ? 'remove' : 'include', placeIds: [place.id] })
        if (result.review.length) {
          if (!window.confirm('이전에 뺀 장소입니다. 다시 저장할까요?')) return
          await change({ ...group, revision: result.collectionRevision }, { kind: 'restore', placeIds: [place.id] })
        }
      })}>{group.name}<Icon name={included ? 'check' : 'plus'} /></button>
  })
  else fields = <>
    {mode === '장소 추가' && <label>목록<select name="group">{groups.map(g =>
      <option key={g.collectionId} value={g.collectionId}>{g.name}</option>)}</select></label>}
    <label>이름<input required name="name" maxLength={mode === '목록 만들기' ? 120 : mode === '메뉴 추가' ? 160 : 200} /></label>
    {mode === '메뉴 추가' && <label>가격 (원)<input type="number" name="price" min="0" max="2147483647"
      inputMode="numeric" placeholder="선택 입력" /></label>}
    {mode === '장소 추가' && <>
      <label>주소<input name="address" maxLength={500} /></label><label>분류<input name="category" maxLength={300} /></label>
      <div className="line"><label>위도<input name="latitude" type="number" min="-90" max="90" step="any" /></label>
        <label>경도<input name="longitude" type="number" min="-180" max="180" step="any" /></label></div>
      <small>좌표를 입력하면 지도에도 표시됩니다.</small>
    </>}
  </>
  const content = <>
    <div className="line"><h2>{mode}</h2><button onClick={dismiss} aria-label="닫기"><Icon name="x" /></button></div>
    <form onChange={() => setDirty(true)} onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      void run(() => submit(data))
    }}>
      <fieldset disabled={busy}>{fields}
        {error && <p role="alert">{error}</p>}
        {mode !== '저장한 목록' && (mode !== '메모' || place?.privateRevision) && <button className="primary">저장</button>}
      </fieldset>
    </form>
  </>
  if (inline) return <section className="inlineEditor" tabIndex={-1} ref={panel} aria-label={mode}
    onKeyDown={event => { if (event.key === 'Escape') dismiss() }}>{content}</section>
  return <dialog ref={dialog} aria-label={mode} onCancel={event => { event.preventDefault(); dismiss() }}>
    {content}
  </dialog>
}
