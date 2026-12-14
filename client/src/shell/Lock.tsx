import { useState } from 'react'
import { ArrowRight, UserRound, KeyRound, LoaderCircle, Eye, EyeOff } from 'lucide-react'
import { motion } from 'framer-motion'
import { api, useSystem } from '../store/system'
import type { Session } from '@cloudmac/shared'
export const time = (d: Date) =>
  d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
export const date = (d: Date) =>
  d.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
export function Lock({ now }: { now: Date }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [show, toggle] = useState(false)
  return (
    <motion.main
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="lock text-white text-center"
    >
      <div className="clock">
        <div className="text-xl sm:text-2xl font-medium tracking-wide">{date(now)}</div>
        <div className="digits">{time(now)}</div>
      </div>
      <form
        className="login"
        onSubmit={async (e) => {
          e.preventDefault()
          const body = Object.fromEntries(new FormData(e.currentTarget))
          setBusy(true)
          setError('')
          try {
            useSystem.getState().login(await api<Session>('auth/login', body))
          } catch (e) {
            setError((e as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <img className="avatar" src="/1.jpg" alt="" />
        <h1 className="text-[21px] font-semibold mb-4 drop-shadow">管理员</h1>
        <label>
          <UserRound size={17} />
          <input
            aria-label="账号"
            name="username"
            autoComplete="username"
            placeholder="输入账号"
            required
          />
        </label>
        <label>
          <KeyRound size={17} />
          <input
            aria-label="密码"
            type={show ? 'text' : 'password'}
            name="password"
            autoComplete="current-password"
            placeholder="输入密码"
            required
          />
          <button type="button" aria-label="显示或隐藏密码" onClick={() => toggle(!show)}>
            {show ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
          <button className="submit" disabled={busy} aria-label="登录">
            {busy ? <LoaderCircle size={17} className="animate-spin" /> : <ArrowRight size={18} />}
          </button>
        </label>
        <div className="h-6 text-sm mt-2" role="alert">
          {error}
        </div>
      </form>
    </motion.main>
  )
}
