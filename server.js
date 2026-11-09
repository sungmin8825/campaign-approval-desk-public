// 캠페인 승인 데스크 — 첫 배포 시험용 최소 서버 (의존성 없음)
const http = require('node:http');

const PORT = Number(process.env.PORT) || 3000;

const page = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>캠페인 승인 데스크</title>
</head>
<body>
<h1>AX 인재전쟁 배포 테스트</h1>
</body>
</html>
`;

const server = http.createServer((req, res) => {
  const path = (req.url || '/').split('?')[0];
  if (path === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }
  if (path === '/' || path === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('not found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`listening on ${PORT}`);
});
