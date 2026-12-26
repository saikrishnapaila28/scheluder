import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import {
  handleCallback,
  handleLogout,
  handleRefresh,
  handleStart,
  handleStatus,
} from './functions/_lib/oauth.js'

const root = fileURLToPath(new URL('./dist/',import.meta.url))
const mime = {
  '.js':'text/javascript', '.html':'text/html', '.css':'text/css',
  '.webmanifest':'application/manifest+json', '.svg':'image/svg+xml',
  '.webp':'image/webp', '.woff2':'font/woff2', '.png':'image/png', '.txt':'text/plain'
}
const address = 'http://127.0.0.1:4917/'

async function runProxyHandler(req, res, handler) {
  const fullUrl = new URL(req.url || '/', address)
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item)
    } else if (v !== undefined) {
      headers.set(k, String(v))
    }
  }
  const webReq = new Request(fullUrl.toString(), { method: req.method, headers })
  const webRes = await handler(webReq, process.env)
  const outHeaders = {}
  webRes.headers.forEach((v, k) => {
    if (k.toLowerCase() !== 'set-cookie') outHeaders[k] = v
  })
  const setCookies = typeof webRes.headers.getSetCookie === 'function' ? webRes.headers.getSetCookie() : []
  if (setCookies.length) outHeaders['Set-Cookie'] = setCookies
  const buf = Buffer.from(await webRes.arrayBuffer())
  res.writeHead(webRes.status, outHeaders)
  res.end(buf)
}

const server = createServer(async (req,res)=>{
  try {
    if(req.headers.host==='localhost:4917'){
      return res.writeHead(302,{Location:'http://127.0.0.1:4917'+(req.url||'/')}).end()
    }
    if(req.headers.host!=='127.0.0.1:4917')return res.writeHead(403).end()
    const pathname = decodeURIComponent(new URL(req.url,address).pathname)

    // Option B Google OAuth proxy routes (identical handlers to Cloudflare Pages Functions)
    if (pathname === '/api/auth/google/status' && req.method === 'GET') {
      return await runProxyHandler(req, res, handleStatus)
    }
    if (pathname === '/api/auth/google/start' && req.method === 'GET') {
      return await runProxyHandler(req, res, handleStart)
    }
    if (pathname === '/api/auth/google/callback' && req.method === 'GET') {
      return await runProxyHandler(req, res, handleCallback)
    }
    if (pathname === '/api/auth/google/refresh' && req.method === 'POST') {
      return await runProxyHandler(req, res, handleRefresh)
    }
    if (pathname === '/api/auth/google/logout' && req.method === 'POST') {
      return await runProxyHandler(req, res, handleLogout)
    }

    if(!['HEAD','GET'].includes(req.method))return res.writeHead(403).end()
    const mapped = pathname==='/' ? 'index.html' : pathname==='/privacy' ? 'privacy.html' : '.'+pathname
    const file = resolve(root, mapped)
    const type = mime[extname(file)]
    if (!file.startsWith(resolve(root)+sep)||!type)throw Error()
    const bytes = await readFile(file)
    res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'})
    res.end(bytes)
  } catch { res.writeHead(404).end('File unavailable') }
})
server.on('error',err=>{console.error('Daybloom could not start.',err.message);process.exitCode=1})
server.listen(4917,'127.0.0.1',()=>{
  console.log('Daybloom is ready at '+address+'  Press Ctrl+C to stop.')
  if(process.argv.includes('--open')&&process.platform==='win32')execFile('explorer.exe',[address],()=>{})
})
