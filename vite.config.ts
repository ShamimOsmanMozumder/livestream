import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import http from 'http'
import https from 'https'

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 20, maxFreeSockets: 10 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 20, maxFreeSockets: 10 });

function streamProxyPlugin() {
  return {
    name: 'stream-proxy',
    configureServer(server: any) {
      server.middlewares.use('/api/stream', (req: any, res: any, next: any) => {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            'access-control-allow-origin': '*',
            'access-control-allow-methods': 'GET, HEAD, OPTIONS',
            'access-control-allow-headers': '*',
            'access-control-max-age': '86400',
          });
          res.end();
          return;
        }
        next();
      });

      server.middlewares.use('/api/stream', (req: any, res: any) => {
        const urlParam = new URL(req.url!, `http://${req.headers.host}`).searchParams.get('url');
        if (!urlParam) {
          res.writeHead(400);
          res.end('Missing url param');
          return;
        }

        const followRedirects = (targetUrl: string, redirectCount = 0) => {
          if (redirectCount > 5) {
            if (!res.headersSent) { res.writeHead(508); res.end('Too many redirects'); }
            return;
          }

          let target: URL;
          try { target = new URL(targetUrl); } catch {
            if (!res.headersSent) { res.writeHead(400); res.end('Invalid URL'); }
            return;
          }

          const isHttps = target.protocol === 'https:';
          const lib = isHttps ? https : http;
          const agent = isHttps ? httpsAgent : httpAgent;

          const opts = {
            hostname: target.hostname,
            port: target.port || (isHttps ? 443 : 80),
            path: target.pathname + target.search,
            method: 'GET',
            agent,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
              'Accept': '*/*',
              'Accept-Encoding': 'identity',
              'Connection': 'keep-alive',
              'Host': target.host,
            },
          };

          const proxyReq = lib.request(opts, (proxyRes: any) => {
            if ([301, 302, 303, 307, 308].includes(proxyRes.statusCode)) {
              const location = proxyRes.headers.location;
              if (location) {
                proxyRes.resume();
                const nextUrl = location.startsWith('http') ? location : new URL(location, targetUrl).href;
                followRedirects(nextUrl, redirectCount + 1);
                return;
              }
            }

            const headers: Record<string, string> = {};
            for (const [k, v] of Object.entries(proxyRes.headers)) {
              if (v) headers[k] = Array.isArray(v) ? v.join(', ') : String(v);
            }
            headers['access-control-allow-origin'] = '*';
            headers['access-control-allow-headers'] = '*';
            headers['access-control-allow-methods'] = 'GET, HEAD, OPTIONS';
            headers['access-control-expose-headers'] = '*';
            delete headers['x-frame-options'];
            delete headers['content-security-policy'];

            res.writeHead(proxyRes.statusCode, headers);
            proxyRes.pipe(res);
            proxyRes.on('error', () => { try { res.end(); } catch {} });
          });

          proxyReq.on('error', () => {
            if (!res.headersSent) { res.writeHead(502); res.end('Proxy error'); }
            else { try { res.end(); } catch {} }
          });
          proxyReq.setTimeout(30000, () => { proxyReq.destroy(); });
          proxyReq.end();
        };

        followRedirects(urlParam);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), streamProxyPlugin()],
  server: {
    port: 3000,
    host: true,
    proxy: {
      '/api/espn': {
        target: 'https://site.api.espn.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/espn/, ''),
        timeout: 60000,
      },
      '/api/espn-core': {
        target: 'https://now.core.api.espn.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/espn-core/, ''),
      },
    },
  },
  build: {
    target: 'es2020',
    minify: 'esbuild',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
          hls: ['hls.js'],
        },
      },
    },
  },
})
