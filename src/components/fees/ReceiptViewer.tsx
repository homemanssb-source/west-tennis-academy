'use client'

import { useEffect, useState } from 'react'

/** 입력 한 건에 붙은 영수증 사진들을 화면 위에 띄워 보여준다 (대표·결제담당 공용) */
export default function ReceiptViewer({ entryId, title, onClose }: { entryId: string; title?: string; onClose: () => void }) {
  const [urls, setUrls] = useState<string[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    fetch('/api/fees/entry?receipts=' + entryId)
      .then(async r => {
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d?.error ?? '영수증을 열 수 없습니다')
        if (alive) setUrls(d.urls ?? [])
      })
      .catch(e => { if (alive) setError((e as Error).message) })
    return () => { alive = false }
  }, [entryId])

  return (
    <div onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(0,0,0,.6)', overflowY: 'auto', padding: '1rem' }}>
      <div onClick={e => e.stopPropagation()}
        style={{ maxWidth: 560, margin: '0 auto', background: 'white', borderRadius: '1rem', padding: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
          <b style={{ fontSize: '0.95rem' }}>영수증{urls && urls.length > 1 ? ` ${urls.length}장` : ''}</b>
          {title && <span style={{ color: '#6b7280', fontSize: '0.8rem' }}>{title}</span>}
          <button onClick={onClose} aria-label="닫기"
            style={{ marginLeft: 'auto', border: '1.5px solid #e5e7eb', background: 'white', borderRadius: '0.625rem', padding: '0.3rem 0.75rem', cursor: 'pointer', fontSize: '0.85rem' }}>
            닫기
          </button>
        </div>
        {error && <div style={{ color: '#b91c1c', fontSize: '0.875rem', fontWeight: 700 }}>{error}</div>}
        {!urls && !error && <div style={{ color: '#9ca3af', fontSize: '0.875rem', textAlign: 'center', padding: '2rem' }}>불러오는 중...</div>}
        {urls?.map((u, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={u} src={u} alt={`영수증 ${i + 1}`}
            style={{ display: 'block', width: '100%', borderRadius: '0.625rem', border: '1px solid #e5e7eb', marginBottom: '0.625rem' }} />
        ))}
      </div>
    </div>
  )
}
