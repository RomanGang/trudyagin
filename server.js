'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const session = require('express-session');
const methodOverride = require('method-override');
const morgan = require('morgan');
const expressLayouts = require('express-ejs-layouts');
const helmet = require('helmet');
const compression = require('compression');
const csurf = require('csurf');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

// db replaced with file-based store
const { attachLocals } = require('./src/middlewares/locals');

const authRoutes = require('./src/routes/auth');
const jobRoutes = require('./src/routes/jobs');
const profileRoutes = require('./src/routes/profiles');
const reviewRoutes = require('./src/routes/reviews');
const miscRoutes = require('./src/routes/misc');
const messageRoutes = require('./src/routes/messages');
const notificationsRoutes = require('./src/routes/notifications');
const adminRoutes = require('./src/routes/admin');
const { subscribe } = require('./src/sse');

const app = express();
// SSE keep-alive works best when proxies allow it
// We'll expose /events endpoint below

// Trust single proxy (безопасно для rate-limit и достаточно для туннелей)
app.set('trust proxy', 1);

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'src', 'views'));
app.use(expressLayouts);
app.set('layout', 'layout');

// Serve minified app.css с авто-обновлением по mtime (без внешних зависимостей)
let __cssCache = { mtimeMs: 0, etag: '', content: '' };
app.get('/static/css/app.css', (req, res, next) => {
  try {
    const cssPath = path.join(__dirname, 'public', 'css', 'app.css');
    const st = fs.statSync(cssPath);
    if (!__cssCache.content || __cssCache.mtimeMs !== st.mtimeMs) {
      const raw = fs.readFileSync(cssPath, 'utf8');
      const min = raw
        .replace(/\/\*[^]*?\*\//g, '')
        .replace(/\s{2,}/g, ' ')
        .replace(/\n/g, '')
        .replace(/\s*{\s*/g, '{')
        .replace(/\s*}\s*/g, '}')
        .replace(/\s*;\s*/g, ';')
        .replace(/\s*:\s*/g, ':')
        .replace(/;}/g, '}');
      __cssCache = { mtimeMs: st.mtimeMs, etag: `W/\"css-${st.mtimeMs}\"`, content: min };
    }
    const inm = req.headers['if-none-match'];
    if (inm && inm === __cssCache.etag) {
      res.statusCode = 304; // Not Modified
      return res.end();
    }
    res.setHeader('Content-Type', 'text/css; charset=utf-8');
    // Разрешаем кеш браузера, но всегда переиспользуем ETag (перечитываем при изменении файла)
    res.setHeader('ETag', __cssCache.etag);
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    return res.send(__cssCache.content);
  } catch (e) { return next(); }
});

// Static assets
app.use('/static', express.static(path.join(__dirname, 'public'), { maxAge: '7d', etag: true }));
console.log('Serving uploads from:', path.join(__dirname, 'public', 'uploads'));
app.use('/uploads', express.static(path.join(__dirname, 'public', 'uploads')));
// Favicon handler to avoid 404
app.get('/favicon.ico', (req, res) => res.status(204).end());
// Robots and PWA manifest at root
app.get('/robots.txt', (req, res) => res.sendFile(path.join(__dirname, 'public', 'robots.txt')));
app.get('/manifest.webmanifest', (req, res) => res.sendFile(path.join(__dirname, 'public', 'manifest.webmanifest')));
app.get('/sw.js', (req, res) => res.sendFile(path.join(__dirname, 'public', 'sw.js')));
app.get('/sitemap.xml', (req, res) => {
  const base = `${req.protocol}://${req.get('host')}`;
  const now = new Date().toISOString();
  const urls = [
    '/',
    '/jobs',
    '/workers',
    '/employers',
    '/about'
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n`+
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`+
    urls.map(u=>`<url><loc>${base}${u}</loc><lastmod>${now}</lastmod></url>`).join('')+
    `</urlset>`;
  res.type('application/xml').send(body);
});

// Middlewares
app.use(helmet());
// Content Security Policy to allow Bootstrap CDN and inline scripts used in templates
app.use(helmet.contentSecurityPolicy({
  useDefaults: true,
  directives: {
    "script-src": ["'self'", "https://cdn.jsdelivr.net", "'unsafe-inline'"],
    "style-src": ["'self'", "https://cdn.jsdelivr.net", "'unsafe-inline'"],
    "img-src": ["'self'", "data:"],
    "font-src": ["'self'", "https://cdn.jsdelivr.net", "data:"],
    "worker-src": ["'self'"],
    "connect-src": ["'self'", "https://*.trycloudflare.com", "https://*.lhr.life", "http://localhost:*"],
    "object-src": ["'none'"],
    "frame-ancestors": ["'self'"]
  }
}));
app.use(compression());
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride('_method'));
if (process.env.NODE_ENV !== 'production') {
  app.use(morgan('dev'));
}
app.use(session({
  name: 'trudyagin.sid',
  secret: process.env.SESSION_SECRET || 'change_me_in_env',
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    maxAge: 1000 * 60 * 60 * 24 * 7,
    httpOnly: true,
    sameSite: 'lax',
    secure: false
  }
}));

// CSRF protection with header support for AJAX
// Разрешаем токен из заголовка 'x-csrf-token' для fetch
app.use(csurf({ cookie: false, value: (req) => req.headers['x-csrf-token'] || req.body?._csrf || req.query._csrf }));

app.use(attachLocals);

// Rate limit sensitive endpoints (только для POST, GET страницы логина не лимитируем)
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
app.use('/auth/login', (req, res, next) => req.method === 'POST' ? authLimiter(req, res, next) : next());
app.use('/auth/register', (req, res, next) => req.method === 'POST' ? authLimiter(req, res, next) : next());
// Light limits for spam protection
const writeLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 }); // 30 write req/min per IP
app.use(['/jobs', '/messages'], (req, res, next) => req.method === 'POST' ? writeLimiter(req, res, next) : next());

// Routes
app.use('/', miscRoutes);
app.use('/auth', authRoutes);
app.use('/jobs', jobRoutes);
app.use('/profiles', profileRoutes);
app.use('/reviews', reviewRoutes);
app.use('/messages', messageRoutes);
app.use('/notifications', notificationsRoutes);
app.use('/admin', adminRoutes);

// Server-Sent Events for realtime updates
app.get('/events', (req, res) => {
  try {
    if (!req.session || !req.session.user) return res.status(401).end();
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    // initial hello
    try { res.write(`event: hello\n`+`data: {"ok":true}\n\n`); } catch(e){}
    subscribe(req.session.user.id, res);
  } catch (e) {
    try { res.status(500).end(); } catch(_) {}
  }
});

// Cities API for autocomplete
app.get('/api/cities', (req, res) => {
  try {
    const { Store } = require('./src/store');
    const q = String(req.query.q || '').slice(0, 60);
    const list = Store.listCities(q, 100);
    res.json({ items: list });
  } catch (e) {
    res.json({ items: [] });
  }
});

// Global suggest API
app.get('/api/suggest', (req, res) => {
  try {
    const { Store } = require('./src/store');
    const q = String(req.query.q || '').slice(0, 80);
    const items = Store.globalSuggest(q, 12);
    res.json({ items });
  } catch (e) {
    res.json({ items: [] });
  }
});

// Fresh CSRF token endpoint for AJAX clients
app.get('/api/csrf', (req, res) => {
  try {
    const token = req.csrfToken ? req.csrfToken() : null;
    return res.json({ token });
  } catch (e) {
    return res.json({ token: null });
  }
});

// CSRF error handler
app.use((err, req, res, next) => {
  if (err && err.code === 'EBADCSRFTOKEN') {
    try {
      const wantsJson = (req.headers['accept'] || '').includes('application/json') || req.xhr;
      if (wantsJson) {
        return res.status(200).json({ ok: false, error: 'csrf', refresh: true });
      }
      req.session.flash = { type: 'warning', message: 'Сессия обновлена. Повторите действие.' };
      const back = req.get('referer') || '/';
      return res.redirect(back);
    } catch (e) {
      return res.redirect('/');
    }
  }
  return next(err);
});

// Multer: дружелюбная обработка больших файлов
app.use((err, req, res, next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    try { req.session.flash = { type: 'danger', message: 'Файл слишком большой (макс. 2 МБ)' }; } catch(e) {}
    const back = req.originalUrl && req.originalUrl.startsWith('/profiles') ? '/profiles/me/edit' : '/';
    return res.redirect(back);
  }
  return next(err);
});

// Generic error handler → render friendly 500 page
app.use((err, req, res, next) => {
  try { console.error(err); } catch(e) {}
  try {
    return res.status(500).render('500', { title: 'Ошибка сервера' });
  } catch (e) {
    return res.status(500).send('Внутренняя ошибка сервера');
  }
});

// 404
app.use((req, res) => {
  res.status(404).render('404', { title: 'Страница не найдена' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Trudyagin started on http://localhost:${PORT}`);
});

