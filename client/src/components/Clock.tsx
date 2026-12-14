import { useEffect, useState } from 'react'
export function Clock({ large = false, compact = false }) {
  const [now, tick] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => tick(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  const date = now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
  const time = now.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  return large ? (
    <div className="clock">
      <div className="text-xl sm:text-2xl font-medium tracking-wide">{date}</div>
      <div className="digits">{time}</div>
    </div>
  ) : (
    <time className="tabular-nums">
      {!compact && date + '　'}
      {time}
    </time>
  )
}
