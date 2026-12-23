import http from 'http';
import { spawn } from 'child_process';
import url from 'url';

const PORT = 3333;

const server = http.createServer((req, res) => {
  const parsedUrl = url.parse(req.url, true);
  
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  
  if (req.method === 'OPTIONS') {
    res.end();
    return;
  }
  
  if (parsedUrl.pathname === '/open') {
    const file = parsedUrl.query.file;
    if (file) {
      console.log('[DevTools] Opening:', file);
      const child = spawn('code', ['-g', String(file)], { 
          stdio: 'ignore', 
          shell: true,
          detached: true
      });
      
      child.unref();

      res.end('ok');
    } else {
      res.statusCode = 400;
      res.end('missing file');
    }
  } else {
    res.statusCode = 404;
    res.end();
  }
});

server.listen(PORT, () => {
  console.log(`[DevTools] Server listening on http://localhost:${PORT}`);
});
