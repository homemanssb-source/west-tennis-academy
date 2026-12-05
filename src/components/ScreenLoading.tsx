/** 화면을 여는 동안 바로 보여주는 자리표시 (서버 응답을 기다리며 멈춘 것처럼 보이지 않게) */
export default function ScreenLoading() {
  return (
    <div style={{ background: '#f9fafb', minHeight: '100vh' }}>
      <style>{`@keyframes wta-spin { to { transform: rotate(360deg) } }`}</style>
      <div style={{ background: 'white', borderBottom: '1.5px solid #f3f4f6', height: '3.25rem' }} />
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem', paddingTop: '5rem', color: '#9ca3af', fontSize: '0.875rem' }}>
        <div style={{ width: 28, height: 28, border: '3px solid #e5e7eb', borderTopColor: '#16A34A', borderRadius: '50%', animation: 'wta-spin .7s linear infinite' }} />
        불러오는 중...
      </div>
    </div>
  )
}
