import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'

const root = fileURLToPath(new URL('./dist/',import.meta.url))
const mime = {
  '.js':'text/javascript', '.html':'text/html', '.css':'text/css',
  '.webmanifest':'application/manifest+json', '.svg':'image/svg+xml',
  '.webp':'image/webp', '.woff2':'font/woff2', '.png':'image/png', '.txt':'text/plain'
}
const address = 'http://127.0.0.1:4917/'
const server = createServer(async (req,res)=>{
  try {
    if(req.headers.host==='localhost:4917'){
      return res.writeHead(302,{Location:'http://127.0.0.1:4917'+(req.url||'/')}).end()
    }
    if(req.headers.host!=='127.0.0.1:4917'||!['HEAD','GET'].includes(req.method))return res.writeHead(403).end()
    const path = decodeURIComponent(new URL(req.url,address).pathname)
    const file = resolve(root, path==='/'?'index.html':'.'+path)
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
