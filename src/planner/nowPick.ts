/** Which item the Now page leads with: "r:<routineId>:<period>" or "t:<taskId>". Kept in this browser. */
const KEY = 'nexus.planner.nowPick'

export const getNowPick = () => localStorage.getItem(KEY)
export function setNowPick(key: string | null) {
  if (key) localStorage.setItem(KEY, key)
  else localStorage.removeItem(KEY)
  window.dispatchEvent(new Event('nexus:now-pick'))
}
