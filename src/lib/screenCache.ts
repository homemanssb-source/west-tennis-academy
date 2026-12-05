/**
 * 화면 사이를 오갈 때 방금 본 데이터를 바로 다시 보여주기 위한 메모리 보관함.
 * 화면을 열면 보관된 내용을 먼저 그리고, 서버에서 새로 받은 내용으로 곧바로 바꾼다.
 * 브라우저 탭 안에서만 유지되고 새로고침하면 비워진다 (디스크에 남기지 않는다).
 */
const store = new Map<string, unknown>()

export function cacheGet<T>(key: string): T | undefined {
  return store.get(key) as T | undefined
}

export function cacheSet(key: string, value: unknown) {
  store.set(key, value)
}
