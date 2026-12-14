import { useState } from 'react'
import { ArrowRight, UserRound, KeyRound, LoaderCircle, Eye, EyeOff } from 'lucide-react'
import { motion, useAnimationControls } from 'framer-motion'
import { useAuthStore } from '../store/auth'
import { Clock } from './Clock'
export function LockScreen() {
  const { login, isLoading: busy } = useAuthStore()
  const controls = useAnimationControls()
  const [error, setError] = useState(''),
    [show, toggle] = useState(false)
  return (
    <main className="lock text-white text-center">
      <div className="absolute inset-0 backdrop-blur-2xl opacity-50 -z-10" />
      <div className="lock-brand">
        <img src="/cloud.svg" alt="" width="27" />
        CloudMac OS
      </div>
      <Clock large />
      <motion.form
        animate={controls}
        className="login"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          const fields = new FormData(e.currentTarget)
          setError('')
          try {
            await login(String(fields.get('username')), String(fields.get('password')))
          } catch (error) {
            setError(
              error instanceof TypeError ? '无法连接服务器，请稍后再试' : (error as Error).message,
            )
            void controls.start({ x: [0, -9, 8, -5, 4, 0], transition: { duration: 0.32 } })
            navigator.vibrate?.(40)
          }
        }}
      >
        <img className="avatar" src="/1.jpg" alt="" />
        <h1 className="text-[21px] font-semibold mb-4 drop-shadow">管理员</h1>
        <label>
          <UserRound size={17} />
          <input
            aria-label="用户名"
            autoCapitalize="none"
            spellCheck={false}
            name="username"
            autoComplete="username"
            placeholder="输入用户名"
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
        <div className="min-h-6 text-sm mt-2" role="alert">
          {error}
        </div>
      </motion.form>
    </main>
  )
}
