import type { FastifyInstance } from 'fastify'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const MAX_HTML_BYTES = 6 * 1024 * 1024

function privateAddress(ip: string) {
  let addr = ip.toLowerCase()
  if (addr.startsWith('::ffff:')) addr = addr.slice(7)
  if (addr === '::1' || addr === '0.0.0.0') return true
  if (addr.startsWith('10.') || addr.startsWith('127.') || addr.startsWith('169.254.') || addr.startsWith('192.168.'))
    return true
  if (addr.startsWith('172.')) {
    const second = Number(addr.split('.')[1])
    if (second >= 16 && second <= 31) return true
  }
  if (addr.startsWith('fc') || addr.startsWith('fd') || addr.startsWith('fe80')) return true
  return false
}

// 仅允许访问公网 http/https，阻止借代理探测回环与内网地址。
async function assertPublicHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local'))
    throw new Error('仅支持访问公网网站')
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((item) => item.address)
  if (!addresses.length || addresses.some(privateAddress)) throw new Error('仅支持访问公网网站')
}

function escapeAttr(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// 注入到被代理页面里的脚本：把 target=_blank / window.open / GET 表单都留在 CloudMac 的代理路径里。
// 用原始字符串而不是函数 toString()：dev 下 tsx/esbuild 会给函数注入 __name 等辅助调用，浏览器里不存在。
const NAV_SCRIPT = `(function(){
  var PROXY = '/api/web-nav?url=';
  function go(url){ location.href = PROXY + encodeURIComponent(url); }
  function absolute(href){ try { var u = new URL(href, document.baseURI); return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : ''; } catch (e) { return ''; } }
  try { window.open = function(url){ if (url) { var t = absolute(String(url)); if (t) go(t); } return null; }; } catch (e) {}
  document.addEventListener('click', function(event){
    var el = event.target;
    var anchor = el && el.closest ? el.closest('a[href]') : null;
    if (!anchor) return;
    var raw = anchor.getAttribute('href') || '';
    if (!raw || raw.charAt(0) === '#') return;
    var target = absolute(anchor.href);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    go(target);
  }, true);
  document.addEventListener('submit', function(event){
    var form = event.target;
    if (!form || form.tagName !== 'FORM') return;
    var method = (form.getAttribute('method') || 'get').toLowerCase();
    if (method !== 'get') return;
    event.preventDefault();
    var action = absolute(form.getAttribute('action') || document.baseURI);
    if (!action) return;
    var url = new URL(action);
    var data = new FormData(form);
    data.forEach(function(value, key){ if (typeof value === 'string') url.searchParams.append(key, value); });
    go(url.href);
  }, true);
  function report(){ try { parent.postMessage({ type: 'cloudmac-webnav', title: document.title || '' }, '*'); } catch (e) {} }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', report, { once: true });
  else report();
  window.addEventListener('load', report);
})();`

function rewriteHtml(html: string, finalUrl: string) {
  const base = '<base href="' + escapeAttr(finalUrl) + '">'
  const script = '<script>' + NAV_SCRIPT + '</script>'
  let out = html
  const existingBase = /<base\b/i.test(out)
  const head = /<head\b[^>]*>/i.exec(out)
  const injection = (existingBase ? '' : base) + script
  if (head) {
    const at = head.index + head[0].length
    out = out.slice(0, at) + injection + out.slice(at)
  } else {
    const htmlTag = /<html\b[^>]*>/i.exec(out)
    if (htmlTag) {
      const at = htmlTag.index + htmlTag[0].length
      out = out.slice(0, at) + '<head>' + base + '</head>' + script + out.slice(at)
    } else {
      out = base + script + out
    }
  }
  return out
}

export function webNav(api: FastifyInstance) {
  // 同样注册在 auth(api) 之后，继承 requireAuth 的 onRequest 鉴权钩子。
  api.get('/api/web-nav', async (req, res) => {
    const query = (req.query ?? {}) as { url?: string }
    let target: URL
    try {
      if (typeof query.url !== 'string' || !query.url.trim()) throw new Error('缺少 url 参数')
      target = new URL(query.url.trim())
      if (target.protocol !== 'http:' && target.protocol !== 'https:') throw new Error('仅支持 http/https 网址')
      await assertPublicHost(target.hostname)
    } catch (err) {
      return res.code(400).send({ error: err instanceof Error ? err.message : '网址无效' })
    }
    let upstream: Response
    try {
      upstream = await fetch(target, {
        redirect: 'follow',
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
        },
        signal: AbortSignal.timeout(20000),
      })
    } catch {
      return res.code(502).send({ error: '无法访问该网站，请检查网络或改用外部新标签页打开。' })
    }
    const contentType = upstream.headers.get('content-type') || 'application/octet-stream'
    const isHtml = /^text\/html\b/i.test(contentType)
    res.hijack()
    const out = res.raw
    if (!upstream.body) {
      out.writeHead(upstream.status, { 'Content-Type': contentType })
      out.end()
      return
    }
    if (!isHtml) {
      out.writeHead(upstream.status, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
      })
      try {
        await pipeline(Readable.fromWeb(upstream.body as any), out)
      } catch {
        out.destroy()
      }
      return
    }
    let buffer: Buffer
    try {
      buffer = Buffer.from(await upstream.arrayBuffer())
    } catch {
      if (!out.headersSent) {
        out.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
        out.end(JSON.stringify({ error: '读取页面内容失败' }))
      }
      return
    }
    if (buffer.byteLength > MAX_HTML_BYTES) {
      out.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      out.end(JSON.stringify({ error: '页面内容过大，请改用外部新标签页打开。' }))
      return
    }
    const html = rewriteHtml(buffer.toString('utf8'), upstream.url || target.href)
    const payload = Buffer.from(html, 'utf8')
    out.writeHead(upstream.status >= 200 && upstream.status < 600 ? upstream.status : 200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': payload.byteLength,
      'Cache-Control': 'no-store',
    })
    out.end(payload)
  })
}