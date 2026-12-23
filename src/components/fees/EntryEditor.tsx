'use client'

import { useEffect, useState } from 'react'
import { METHOD_LABEL, PayMethod } from '@/lib/feeCalc'

const MAX_RECEIPTS = 5
const won = (n: number) => n.toLocaleString('ko-KR')

/** 휴대폰 사진은 수 MB 라서 올리기 전에 긴 변 1600px JPEG 로 줄인다 */
export async function shrink(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.8))
    return blob ?? file
  } catch {
    return file
  }
}

export interface EditableEntry { id: string; amount: number; method: PayMethod; memo: string | null; receipt_count: number; lessons?: number | null }

/** 자주 쓰는 수업 횟수 */
export const LESSON_PRESETS = [4, 8, 12]
/** 횟수 칸에 적은 글자 → 숫자. 비우면 null, 1~99 가 아니면 undefined */
export function lessonsOf(text: string): number | null | undefined {
  const t = text.replace(/[\s회]/g, '')
  if (!t) return null
  return /^\d{1,2}$/.test(t) && Number(t) >= 1 ? Number(t) : undefined
}

const S = {
  label: { display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#6b7280', margin: '0.875rem 0 0.375rem' },
  input: { width: '100%', boxSizing: 'border-box', padding: '0.625rem 0.75rem', border: '1.5px solid #e5e7eb', borderRadius: '0.75rem', fontSize: '0.95rem', background: 'white', color: '#111827', fontFamily: 'inherit' },
  muted: { color: '#9ca3af', fontSize: '0.8rem', fontWeight: 400 },
  btn: { border: '1.5px solid #e5e7eb', background: 'white', borderRadius: '0.75rem', padding: '0.75rem', cursor: 'pointer', fontSize: '0.95rem', fontWeight: 700, color: '#4b5563', fontFamily: 'inherit' },
} as const

/** 입력 한 건의 금액·결제 방식·메모를 고치고 사진을 더 붙이는 창 (대표·결제담당 공용) */
export default function EntryEditor({ entry, title, onClose, onSaved }: {
  entry: EditableEntry; title?: string; onClose: () => void; onSaved: (msg: string) => void
}) {
  const [amount, setAmount] = useState(String(entry.amount))
  const [method, setMethod] = useState<PayMethod>(entry.method)
  const [memo, setMemo] = useState(entry.memo ?? '')
  const [lessons, setLessons] = useState(entry.lessons ? String(entry.lessons) : '')
  const [files, setFiles] = useState<File[]>([])
  const [previews, setPreviews] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => () => { previews.forEach(u => URL.revokeObjectURL(u)) }, [previews])

  const room = MAX_RECEIPTS - entry.receipt_count - files.length
  const addFiles = (list: FileList | null) => {
    const picked = Array.from(list ?? []).filter(f => f.type.startsWith('image/')).slice(0, room)
    if (picked.length === 0) return
    const next = [...files, ...picked]
    setFiles(next); setPreviews(next.map(f => URL.createObjectURL(f)))
  }
  const removeFile = (i: number) => {
    const next = files.filter((_, k) => k !== i)
    setFiles(next); setPreviews(next.map(f => URL.createObjectURL(f)))
  }

  const digits = amount.replace(/[,\s원]/g, '')
  const value = Number(digits)
  const amountOk = /^\d+$/.test(digits) && value > 0
  const needReceipt = method === 'card' && entry.receipt_count + files.length === 0
  const count = lessonsOf(lessons)
  const countChanged = count !== undefined && count !== (entry.lessons ?? null)
  const changed = value !== entry.amount || method !== entry.method || memo.trim() !== (entry.memo ?? '') || files.length > 0 || countChanged
  const canSave = amountOk && count !== undefined && !needReceipt && changed && !saving

  const save = async () => {
    if (!canSave) return
    setSaving(true); setError('')
    try {
      const fd = new FormData()
      fd.set('id', entry.id); fd.set('amount', String(value)); fd.set('method', method); fd.set('memo', memo.trim())
      if (countChanged) fd.set('lessons', count === null ? '' : String(count))
      for (const f of files) fd.append('receipt', await shrink(f), 'receipt.jpg')
      const res = await fetch('/api/fees/entry', { method: 'PATCH', body: fd })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error ?? '수정에 실패했습니다')
      onSaved(value !== entry.amount
        ? `${won(entry.amount)}원 → ${won(value)}원 (${METHOD_LABEL[method]}) 으로 수정했습니다`
        : '입력 내용을 수정했습니다')
    } catch (e) { setError((e as Error).message); setSaving(false) }
  }

  return (
    <div onClick={saving ? undefined : onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(0,0,0,.6)', overflowY: 'auto', padding: '1rem' }}>
      <div onClick={e => e.stopPropagation()}
        style={{ maxWidth: 480, margin: '0 auto', background: 'white', borderRadius: '1rem', padding: '1rem', color: '#111827', textAlign: 'left' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <b style={{ fontSize: '0.95rem' }}>입력 수정</b>
          {title && <span style={{ color: '#6b7280', fontSize: '0.8rem' }}>{title}</span>}
        </div>

        <label style={S.label}>결제 금액</label>
        <input style={{ ...S.input, fontSize: '1.25rem', fontWeight: 700, textAlign: 'right' }} inputMode="numeric" autoFocus
          value={amount} onChange={e => setAmount(e.target.value)} />
        {amountOk && value !== entry.amount && (
          <div style={{ ...S.muted, marginTop: 4 }}>
            {won(entry.amount)}원 → <b style={{ color: '#111827' }}>{won(value)}원</b> (장부에서 {value > entry.amount ? '+' : '−'}{won(Math.abs(value - entry.amount))}원)
          </div>
        )}

        <label style={S.label}>이달 수업 횟수 <span style={S.muted}>(선택 · 시간표에 표시됩니다)</span></label>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          {LESSON_PRESETS.map(n => (
            <button key={n} type="button" onClick={() => setLessons(count === n ? '' : String(n))}
              style={{ ...S.btn, padding: '0.55rem 0.9rem', ...(count === n ? { background: '#16A34A', borderColor: '#16A34A', color: 'white' } : {}) }}>
              {n}회
            </button>
          ))}
          <input style={{ ...S.input, width: '5.5rem', textAlign: 'right' }} inputMode="numeric" placeholder="직접" aria-label="수업 횟수 직접 입력"
            value={lessons} onChange={e => setLessons(e.target.value)} />
          <span style={S.muted}>회</span>
        </div>

        <label style={S.label}>결제 방식</label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.5rem' }}>
          {(['card', 'cash', 'transfer'] as PayMethod[]).map(m => (
            <button key={m} type="button" onClick={() => setMethod(m)}
              style={{ ...S.btn, padding: '0.7rem 0', ...(method === m ? { background: '#16A34A', borderColor: '#16A34A', color: 'white' } : {}) }}>
              {METHOD_LABEL[m]}
            </button>
          ))}
        </div>

        <label style={S.label}>
          사진 <span style={S.muted}>(지금 {entry.receipt_count}장 · 더 붙일 수만 있습니다)</span>
        </label>
        {previews.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem' }}>
            {previews.map((u, i) => (
              <div key={u} style={{ position: 'relative', width: 88, height: 88, borderRadius: '0.625rem', overflow: 'hidden', border: '1px solid #e5e7eb' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={u} alt={`추가 사진 ${i + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                <button onClick={() => removeFile(i)} aria-label={`추가 사진 ${i + 1} 빼기`}
                  style={{ position: 'absolute', top: 2, right: 2, width: 22, height: 22, border: 0, borderRadius: '50%', background: 'rgba(0,0,0,.6)', color: 'white', fontSize: '0.9rem', lineHeight: 1, cursor: 'pointer' }}>×</button>
              </div>
            ))}
          </div>
        )}
        {room > 0 && (
          <label style={{ display: 'block', textAlign: 'center', padding: '0.75rem', border: '1.5px dashed #9ca3af', borderRadius: '0.75rem', fontSize: '0.9rem', fontWeight: 600, color: '#374151', cursor: 'pointer', background: '#f9fafb' }}>
            <input type="file" accept="image/*" multiple style={{ display: 'none' }}
              onChange={e => { addFiles(e.target.files); e.target.value = '' }} />
            📷 사진 더 붙이기
          </label>
        )}

        <label style={S.label}>메모 <span style={S.muted}>(선택)</span></label>
        <textarea style={{ ...S.input, resize: 'vertical' }} rows={2} maxLength={200} value={memo} onChange={e => setMemo(e.target.value)} />

        {error && <div style={{ color: '#b91c1c', fontSize: '0.85rem', fontWeight: 700, marginTop: '0.75rem' }}>{error}</div>}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '0.5rem', marginTop: '1rem' }}>
          <button style={S.btn} disabled={saving} onClick={onClose}>닫기</button>
          <button disabled={!canSave} onClick={save}
            style={{ ...S.btn, border: 0, color: 'white', background: canSave ? '#16A34A' : '#d1d5db', cursor: canSave ? 'pointer' : 'default' }}>
            {saving ? '저장 중...' : !amountOk ? '금액을 입력하세요' : count === undefined ? '횟수는 1~99 로 입력하세요' : needReceipt ? '카드는 영수증을 첨부하세요' : !changed ? '바뀐 내용이 없습니다' : '수정 저장'}
          </button>
        </div>
      </div>
    </div>
  )
}
