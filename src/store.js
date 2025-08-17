'use strict';

const fs = require('fs');
const path = require('path');

const dataDir = path.join(__dirname, '..', 'data');
const dbPath = path.join(dataDir, 'trudyagin.json');

if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

function readDb() {
  if (!fs.existsSync(dbPath)) {
    const seed = { users: [], jobs: [], applications: [], reviews: [], messages: [], favorites: [], _seq: 0 };
    fs.writeFileSync(dbPath, JSON.stringify(seed, null, 2));
    return seed;
  }
  const raw = fs.readFileSync(dbPath, 'utf8');
  const db = JSON.parse(raw || '{}');
  db.users = db.users || [];
  db.jobs = db.jobs || [];
  db.applications = db.applications || [];
  db.reviews = db.reviews || [];
  db.messages = db.messages || [];
  db.favorites = db.favorites || [];
  db.user_versions = db.user_versions || [];
  db.notifications = db.notifications || [];
  db._seq = db._seq || 0;
  return db;
}

function writeDb(db) {
  fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
}

function nextId(db) {
  db._seq = (db._seq || 0) + 1;
  return db._seq;
}

// Runtime (in-memory) ephemeral state
const __runtime = { typing: new Map() }; // key: fromId:toId -> timestamp

const Store = {
  getAllUsers() { return readDb().users; },
  getUserByEmail(email) { return readDb().users.find(u => u.email === email); },
  getUserById(id) { return readDb().users.find(u => u.id === Number(id)); },
  createUser(user) {
    const db = readDb();
    if (db.users.some(u => u.email === user.email)) throw new Error('email_taken');
    user.id = nextId(db);
    user.rating = 0;
    user.reviews_count = 0;
    db.users.push(user);
    writeDb(db);
    return user;
  },
  updateUser(id, fields) {
    const db = readDb();
    const u = db.users.find(x => x.id === Number(id));
    if (!u) return null;
    // Save previous snapshot to versions history
    try {
      const snapshot = {
        name: u.name || '',
        phone: u.phone || '',
        about: u.about || '',
        skills: u.skills || '',
        city: u.city || '',
        profile_photo: u.profile_photo || ''
      };
      db.user_versions.push({ id: nextId(db), user_id: Number(id), snapshot, created_at: Date.now() });
    } catch (e) {}
    Object.assign(u, fields);
    writeDb(db);
    return u;
  },

  listJobs(filters = {}) {
    const db = readDb();
    let arr = db.jobs.slice();
    // status filter: default show only open
    const status = filters.status || 'open';
    if (status !== 'all') {
      arr = arr.filter(j => (j.status || 'open') === (status === 'closed' ? 'closed' : 'open'));
    }
    if (filters.q) {
      const q = filters.q.toLowerCase();
      arr = arr.filter(j => (j.title + ' ' + j.description + ' ' + (j.location || '') + ' ' + (j.city || '') + ' ' + (j.district || '')).toLowerCase().includes(q));
    }
    if (filters.city) {
      const c = String(filters.city).toLowerCase().trim();
      if (c) {
        arr = arr.filter(j => [j.city]
          .some(v => (String(v || '').toLowerCase().includes(c))));
      }
    }
    if (filters.district) {
      const d = String(filters.district).toLowerCase().trim();
      arr = arr.filter(j => [j.district, j.location]
        .some(v => (String(v || '').toLowerCase().includes(d))));
    }
    if (filters.category) arr = arr.filter(j => j.category === filters.category);
    if (filters.schedule) arr = arr.filter(j => j.schedule === filters.schedule);

    // ставка: тип и диапазон
    const rateType = String(filters.rate_type || '').trim();
    const hasMin = !(filters.rate_min === undefined || String(filters.rate_min).trim() === '');
    const hasMax = !(filters.rate_max === undefined || String(filters.rate_max).trim() === '');
    const rateMin = hasMin ? Number(filters.rate_min) : null;
    const rateMax = hasMax ? Number(filters.rate_max) : null;

    if (rateType === 'hour') {
      arr = arr.filter(j => typeof j.rate_hour === 'number' && (
        (!hasMin || j.rate_hour >= rateMin) && (!hasMax || j.rate_hour <= rateMax)
      ));
    } else if (rateType === 'shift') {
      arr = arr.filter(j => typeof j.rate_shift === 'number' && (
        (!hasMin || j.rate_shift >= rateMin) && (!hasMax || j.rate_shift <= rateMax)
      ));
    } else if (hasMin || hasMax) {
      // Если тип не выбран, но указан диапазон — оставляем заявки,
      // где хотя бы одна из ставок попадает в диапазон
      arr = arr.filter(j => {
        const rh = (typeof j.rate_hour === 'number') ? j.rate_hour : null;
        const rs = (typeof j.rate_shift === 'number') ? j.rate_shift : null;
        const rhOk = rh !== null && (!hasMin || rh >= rateMin) && (!hasMax || rh <= rateMax);
        const rsOk = rs !== null && (!hasMin || rs >= rateMin) && (!hasMax || rs <= rateMax);
        return rhOk || rsOk;
      });
    }

    // когда работать: сравнение по локальной дате YYYY-MM-DD
    if (filters.when) {
      const toKey = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      const parse = (s) => {
        if (!s) return null;
        const [y,m,d] = String(s).split('-').map(Number);
        if (!y || !m || !d) return null;
        return new Date(y, m-1, d);
      };
      const today = new Date();
      const todayKey = toKey(today);
      const tmr = new Date(today.getFullYear(), today.getMonth(), today.getDate()+1);
      const tmrKey = toKey(tmr);
      const when = String(filters.when);
      if (when === 'today') arr = arr.filter(j => j.work_date && String(j.work_date) === todayKey);
      else if (when === 'tomorrow') arr = arr.filter(j => j.work_date && String(j.work_date) === tmrKey);
      else if (when === 'weekend') arr = arr.filter(j => { const d=parse(j.work_date); if(!d) return false; const w=d.getDay(); return w===0 || w===6; });
    }

    // sort
    const sort = filters.sort || 'newest';
    if (sort === 'budget_desc') arr.sort((a, b) => (b.budget || 0) - (a.budget || 0) || (b.created_at||0)-(a.created_at||0));
    else if (sort === 'budget_asc') arr.sort((a, b) => (a.budget || 0) - (b.budget || 0) || (b.created_at||0)-(a.created_at||0));
    else arr.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
    return arr.map(j => ({ ...j, employer_name: (db.users.find(u => u.id === j.employer_id) || {}).name || '—' }));
  },
  // Search with pagination helper used by jobs index page
  searchJobs(filters = {}, page = 1, per = 24) {
    const itemsAll = this.listJobs(filters);
    const total = itemsAll.length;
    const currentPage = Math.max(1, Number(page || 1));
    const perPage = Math.max(1, Number(per || 24));
    const pages = Math.max(1, Math.ceil(total / perPage));
    const start = (currentPage - 1) * perPage;
    const items = itemsAll.slice(start, start + perPage);
    return { items, total, page: currentPage, pages, per: perPage };
  },
  getJob(id) {
    const db = readDb();
    const job = db.jobs.find(j => j.id === Number(id));
    if (!job) return null;
    const employer = db.users.find(u => u.id === job.employer_id);
    return { ...job, employer_name: employer ? employer.name : '—' };
  },
  createJob(job) {
    const db = readDb();
    job.id = nextId(db);
    job.created_at = Date.now();
    job.status = 'open';
    job.headcount = Number(job.headcount || 1);
    job.city = job.city || '';
    job.district = job.district || '';
    job.views = Number(job.views || 0);
    db.jobs.push(job);
    writeDb(db);
    return job;
  },
  updateJob(jobId, fields) {
    const db = readDb();
    const job = db.jobs.find(j => j.id === Number(jobId));
    if (!job) return null;
    Object.assign(job, fields);
    writeDb(db);
    return job;
  },
  deleteJob(jobId) {
    const db = readDb();
    const id = Number(jobId);
    db.jobs = db.jobs.filter(j => j.id !== id);
    db.applications = db.applications.filter(a => a.job_id !== id);
    db.messages = db.messages.filter(m => m.job_id !== id);
    writeDb(db);
  },
  incrementJobViews(jobId) {
    const db = readDb();
    const job = db.jobs.find(j => j.id === Number(jobId));
    if (!job) return null;
    job.views = Number(job.views || 0) + 1;
    writeDb(db);
    return job.views;
  },

  listApplications(jobId) {
    const db = readDb();
    return db.applications.filter(a => a.job_id === Number(jobId)).map(a => ({
      ...a,
      worker_name: (db.users.find(u => u.id === a.worker_id) || {}).name || '—'
    })).reverse();
  },
  createApplication(app) {
    const db = readDb();
    const exists = db.applications.find(a => a.job_id === Number(app.job_id) && a.worker_id === Number(app.worker_id));
    if (exists) throw new Error('duplicate');
    app.id = nextId(db);
    app.status = 'pending';
    app.created_at = Date.now();
    db.applications.push(app);
    writeDb(db);
    return app;
  },
  updateApplicationStatus(jobId, appId, status, reason = '') {
    const db = readDb();
    const a = db.applications.find(x => x.id === Number(appId) && x.job_id === Number(jobId));
    if (!a) return null;
    a.status = status;
    if (status === 'rejected') {
      a.rejection_reason = String(reason || '').slice(0, 300);
    }
    // auto-close job if accepted count >= headcount
    const job = db.jobs.find(j => j.id === Number(jobId));
    if (job) {
      const accepted = db.applications.filter(x => x.job_id === job.id && x.status === 'accepted').length;
      const need = Number(job.headcount || 1);
      if (accepted >= need) job.status = 'closed';
    }
    writeDb(db);
    return a;
  },

  listLatestJobs(limit = 12) {
    return this.listJobs({}).slice(0, limit);
  },
  listTopWorkers(limit = 8) {
    const db = readDb();
    return db.users.filter(u => u.role === 'worker')
      .sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.reviews_count || 0) - (a.reviews_count || 0))
      .slice(0, limit);
  },

  // Global suggest for header search
  globalSuggest(query = '', limit = 10) {
    const db = readDb();
    const q = String(query || '').trim().toLowerCase();
    const out = [];
    function push(type, label, meta = {}) {
      out.push({ type, label, ...meta });
    }
    if (!q) {
      // popular categories as default
      const cats = ['Разнорабочие','Грузчики','Сварщики','Маляры','Клининг','Сборщики'];
      cats.slice(0, limit).forEach(c => push('category', c));
      return out.slice(0, limit);
    }
    // job titles
    db.jobs.forEach(j => {
      const title = String(j.title || '');
      if (title.toLowerCase().includes(q)) push('job', title, { id: j.id });
    });
    // categories
    Array.from(new Set(db.jobs.map(j => j.category).filter(Boolean))).forEach(c => {
      const s = String(c);
      if (s.toLowerCase().includes(q)) push('category', s);
    });
    // workers skills
    db.users.filter(u => u.role === 'worker').forEach(u => {
      String(u.skills || '').split(',').map(s=>s.trim()).filter(Boolean).forEach(s => {
        if (s.toLowerCase().includes(q)) push('skill', s);
      });
      const name = String(u.name||'');
      if (name.toLowerCase().includes(q)) push('worker', name, { id: u.id });
    });
    // employers names
    db.users.filter(u => u.role === 'employer').forEach(u => {
      const name = String(u.name||'');
      if (name.toLowerCase().includes(q)) push('employer', name, { id: u.id });
    });
    // cities
    this.listCities(q, 10).forEach(c => push('city', c.name));
    // sort by label length then by type priority
    const pri = { job:1, category:2, skill:3, worker:4, employer:5, city:6 };
    return out
      .sort((a,b)=> (a.label.length - b.label.length) || (pri[a.type]||9)-(pri[b.type]||9))
      .slice(0, Math.max(1, Number(limit||10)));
  },

  // Global search aggregator
  globalSearch({ q = '', city = '' } = {}, page = 1, per = 10) {
    const filters = { q, city };
    const jobsAll = this.listJobs({ ...filters, status: 'open' });
    const workersAll = this.listWorkers(filters);
    const employersAll = this.listEmployers(filters);
    function paginate(arr){
      const total = arr.length; const current = Math.max(1, Number(page||1)); const size = Math.max(1, Number(per||10));
      const pages = Math.max(1, Math.ceil(total/size)); const start=(current-1)*size;
      return { items: arr.slice(start, start+size), total, page: current, pages, per: size };
    }
    return {
      jobs: paginate(jobsAll),
      workers: paginate(workersAll),
      employers: paginate(employersAll)
    };
  },

  // People directories
  listWorkers(filters = {}) {
    const db = readDb();
    let arr = db.users.filter(u => u.role === 'worker');
    if (filters.city) {
      const city = String(filters.city).toLowerCase().trim();
      arr = arr.filter(u => (u.city || '').toLowerCase().includes(city));
    }
    if (filters.q) {
      const q = String(filters.q).toLowerCase();
      arr = arr.filter(u => (
        (u.name || '').toLowerCase().includes(q) ||
        (u.skills || '').toLowerCase().includes(q) ||
        (u.about || '').toLowerCase().includes(q)
      ));
    }
    if (filters.category) {
      const cat = String(filters.category).toLowerCase();
      arr = arr.filter(u => (u.skills || '').toLowerCase().includes(cat));
    }
    return arr
      .sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.reviews_count || 0) - (a.reviews_count || 0))
      .slice(0, 200);
  },
  listEmployers(filters = {}) {
    const db = readDb();
    let arr = db.users.filter(u => u.role === 'employer');
    if (filters.city) {
      const city = String(filters.city).toLowerCase().trim();
      arr = arr.filter(u => (u.city || '').toLowerCase().includes(city));
    }
    if (filters.q) {
      const q = String(filters.q).toLowerCase();
      arr = arr.filter(u => (
        (u.name || '').toLowerCase().includes(q) ||
        (u.about || '').toLowerCase().includes(q)
      ));
    }
    // enrich with jobs_count
    return arr.map(e => ({
      ...e,
      jobs_count: db.jobs.filter(j => j.employer_id === e.id).length
    })).slice(0, 200);
  },

  // Distinct list of cities (no districts/locations) from jobs and users
  listCities(query = '', limit = 100) {
    const db = readDb();
    const counts = new Map();
    function add(val) {
      const s = String(val || '').trim();
      if (!s) return;
      const key = s.toLowerCase();
      counts.set(key, { name: s, count: (counts.get(key)?.count || 0) + 1 });
    }
    // only city fields
    db.jobs.forEach(j => { add(j.city); });
    db.users.forEach(u => { add(u.city); });
    let arr = Array.from(counts.values()).sort((a,b)=> b.count - a.count || a.name.localeCompare(b.name));
    const q = String(query||'').trim().toLowerCase();
    if (q) arr = arr.filter(x => x.name.toLowerCase().includes(q));
    return arr.slice(0, Math.max(1, Number(limit||100)));
  },

  // User-specific listings
  listJobsByEmployer(employerId) {
    const db = readDb();
    return db.jobs
      .filter(j => j.employer_id === Number(employerId))
      .map(j => ({
        ...j,
        applications_count: db.applications.filter(a => a.job_id === j.id).length,
        accepted_count: db.applications.filter(a => a.job_id === j.id && a.status === 'accepted').length
      }))
      .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  },
  listApplicationsByWorker(workerId) {
    const db = readDb();
    return db.applications
      .filter(a => a.worker_id === Number(workerId))
      .map(a => ({
        ...a,
        job_title: (db.jobs.find(j => j.id === a.job_id) || {}).title || 'Заявка удалена',
        job_status: (db.jobs.find(j => j.id === a.job_id) || {}).status || 'open',
        job_work_date: (db.jobs.find(j => j.id === a.job_id) || {}).work_date || null,
        job_budget: (db.jobs.find(j => j.id === a.job_id) || {}).budget ?? null,
        job_rate_hour: (db.jobs.find(j => j.id === a.job_id) || {}).rate_hour ?? null,
        job_rate_shift: (db.jobs.find(j => j.id === a.job_id) || {}).rate_shift ?? null,
        employer_id: (db.jobs.find(j => j.id === a.job_id) || {}).employer_id || null,
        employer_name: (db.users.find(u => u.id === ((db.jobs.find(j => j.id === a.job_id) || {}).employer_id)) || {}).name || '—'
      }))
      .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  },

  listReviews(targetUserId) {
    const db = readDb();
    return db.reviews.filter(r => r.target_user_id === Number(targetUserId)).map(r => ({
      ...r,
      author_name: (db.users.find(u => u.id === r.author_id) || {}).name || '—'
    })).reverse();
  },
  createReview({ author_id, target_user_id, rating, text, rating_quality = null, rating_speed = null, rating_communication = null }) {
    const db = readDb();
    const r = { id: nextId(db), author_id: Number(author_id), target_user_id: Number(target_user_id), rating: Number(rating), text: text || '', created_at: Date.now(), rating_quality: rating_quality ? Number(rating_quality) : null, rating_speed: rating_speed ? Number(rating_speed) : null, rating_communication: rating_communication ? Number(rating_communication) : null };
    db.reviews.push(r);
    const user = db.users.find(u => u.id === r.target_user_id);
    if (user) {
      const all = db.reviews.filter(x => x.target_user_id === user.id);
      user.reviews_count = all.length;
      user.rating = all.reduce((s, x) => s + x.rating, 0) / (all.length || 1);
    }
    writeDb(db);
    return r;
  },

  // User profile versions
  listUserVersions(userId, limit = 20) {
    const db = readDb();
    const uid = Number(userId);
    return (db.user_versions || [])
      .filter(v => v.user_id === uid)
      .sort((a,b)=> (b.created_at||0)-(a.created_at||0))
      .slice(0, Math.max(1, Number(limit||20)));
  },
  restoreUserVersion(userId, versionId) {
    const db = readDb();
    const uid = Number(userId);
    const vid = String(versionId);
    const v = (db.user_versions || []).find(x => String(x.id) === vid && x.user_id === uid);
    if (!v) throw new Error('version_not_found');
    const u = db.users.find(x => x.id === uid);
    if (!u) throw new Error('user_not_found');
    Object.assign(u, v.snapshot || {});
    writeDb(db);
  },

  // Messaging
  sendMessage({ from_user_id, to_user_id, text, job_id = null }) {
    const db = readDb();
    const message = {
      id: nextId(db),
      from_user_id: Number(from_user_id),
      to_user_id: Number(to_user_id),
      text: String(text || '').slice(0, 2000),
      created_at: Date.now(),
      read: false,
      job_id: job_id ? Number(job_id) : null
    };
    db.messages.push(message);
    writeDb(db);
    return message;
  },
  attachToMessage(messageId, attachment) {
    const db = readDb();
    const msg = db.messages.find(m => m.id === Number(messageId));
    if (!msg) return null;
    msg.attachment_url = String((attachment && attachment.url) || '');
    msg.attachment_name = String((attachment && attachment.name) || '');
    msg.attachment_type = String((attachment && attachment.type) || '');
    writeDb(db);
    return msg;
  },
  deleteMessage(messageId, byUserId) {
    const db = readDb();
    const mid = Number(messageId);
    const uid = Number(byUserId);
    const m = db.messages.find(x => x.id === mid);
    if (!m) return false;
    if (m.from_user_id !== uid) return false;
    db.messages = db.messages.filter(x => x.id !== mid);
    writeDb(db);
    return true;
  },
  listMessagesBetween(aUserId, bUserId, limit = 200) {
    const db = readDb();
    const a = Number(aUserId), b = Number(bUserId);
    const arr = db.messages
      .filter(m => (m.from_user_id === a && m.to_user_id === b) || (m.from_user_id === b && m.to_user_id === a))
      .sort((x, y) => (x.created_at || 0) - (y.created_at || 0));
    return arr.slice(-limit);
  },
  listJobMessages(jobId, aUserId, bUserId, limit = 200) {
    const db = readDb();
    const a = Number(aUserId), b = Number(bUserId), jid = Number(jobId);
    const arr = db.messages
      .filter(m => m.job_id === jid && ((m.from_user_id === a && m.to_user_id === b) || (m.from_user_id === b && m.to_user_id === a)))
      .sort((x, y) => (x.created_at || 0) - (y.created_at || 0));
    return arr.slice(-limit);
  },
  markConversationAsRead(forUserId, otherUserId) {
    const db = readDb();
    let changed = false;
    db.messages.forEach(m => {
      if (m.to_user_id === Number(forUserId) && m.from_user_id === Number(otherUserId) && !m.read) {
        m.read = true;
        changed = true;
      }
    });
    if (changed) writeDb(db);
  },
  markJobConversationAsRead(forUserId, otherUserId, jobId) {
    const db = readDb();
    let changed = false;
    db.messages.forEach(m => {
      if (m.job_id === Number(jobId) && m.to_user_id === Number(forUserId) && m.from_user_id === Number(otherUserId) && !m.read) {
        m.read = true;
        changed = true;
      }
    });
    if (changed) writeDb(db);
  },
  listConversations(userId) {
    const db = readDb();
    const uid = Number(userId);
    const involved = db.messages.filter(m => m.from_user_id === uid || m.to_user_id === uid);
    const otherIds = new Set();
    involved.forEach(m => otherIds.add(m.from_user_id === uid ? m.to_user_id : m.from_user_id));
    const list = Array.from(otherIds).map(oid => {
      const other = db.users.find(u => u.id === oid) || { id: oid, name: 'Пользователь' };
      const msgs = db.messages
        .filter(m => (m.from_user_id === uid && m.to_user_id === oid) || (m.from_user_id === oid && m.to_user_id === uid))
        .sort((x, y) => (x.created_at || 0) - (y.created_at || 0));
      const last = msgs[msgs.length - 1];
      const unread = msgs.filter(m => m.to_user_id === uid && !m.read).length;
      return { other: { id: other.id, name: other.name, role: other.role, profile_photo: other.profile_photo || '' }, last, unread };
    }).sort((a, b) => (b.last?.created_at || 0) - (a.last?.created_at || 0));
    return list;
  },
  countUnread(userId) {
    const db = readDb();
    return db.messages.filter(m => m.to_user_id === Number(userId) && !m.read).length;
  },

  // Last timestamp of messages from -> to that have been read
  getLastReadTimestamp(fromUserId, toUserId) {
    const db = readDb();
    const from = Number(fromUserId), to = Number(toUserId);
    let ts = 0;
    db.messages.forEach(m => {
      if (m.from_user_id === from && m.to_user_id === to && m.read) {
        ts = Math.max(ts, Number(m.created_at || 0));
      }
    });
    return ts;
  },

  // Typing indicator (ephemeral)
  setTyping(fromUserId, toUserId) {
    const key = `${Number(fromUserId)}:${Number(toUserId)}`;
    __runtime.typing.set(key, Date.now());
  },
  isTyping(fromUserId, toUserId, windowMs = 3000) {
    const key = `${Number(fromUserId)}:${Number(toUserId)}`;
    const ts = __runtime.typing.get(key) || 0;
    return ts > Date.now() - Number(windowMs || 3000);
  },

  // Notifications (separate from messages)
  addNotification({ user_id, text, url = '' }) {
    const db = readDb();
    const n = { id: nextId(db), user_id: Number(user_id), text: String(text||''), url: String(url||''), created_at: Date.now(), read: false };
    db.notifications.push(n);
    writeDb(db);
    return n;
  },
  listNotifications(userId, limit = 20) {
    const db = readDb();
    return db.notifications
      .filter(n => n.user_id === Number(userId))
      .sort((a,b)=> (b.created_at||0)-(a.created_at||0))
      .slice(0, Math.max(1, Number(limit||20)));
  },
  countUnreadNotifications(userId) {
    const db = readDb();
    return db.notifications.filter(n => n.user_id === Number(userId) && !n.read).length;
  },
  markNotificationsRead(userId) {
    const db = readDb();
    let changed = false; db.notifications.forEach(n=>{ if(n.user_id===Number(userId) && !n.read){ n.read=true; changed=true; } });
    if (changed) writeDb(db);
  },

  // Messaging permissions
  hasAcceptedBetween(userAId, userBId) {
    const db = readDb();
    const a = Number(userAId), b = Number(userBId);
    return db.applications.some(app => {
      if (app.status !== 'accepted') return false;
      const job = db.jobs.find(j => j.id === app.job_id);
      if (!job) return false;
      return (
        (app.worker_id === a && job.employer_id === b) ||
        (app.worker_id === b && job.employer_id === a)
      );
    });
  },
  hasAcceptedForJob(jobId, workerId) {
    const db = readDb();
    return db.applications.some(app => app.job_id === Number(jobId) && app.worker_id === Number(workerId) && app.status === 'accepted');
  },
  updateJobStatus(jobId, status) {
    const db = readDb();
    const job = db.jobs.find(j => j.id === Number(jobId));
    if (!job) return null;
    job.status = status;
    writeDb(db);
    return job;
  },
  // Reviews permissions: allowed if there is at least one accepted application between users and the job is closed
  canReview(authorUserId, targetUserId) {
    const db = readDb();
    const a = Number(authorUserId), t = Number(targetUserId);
    return db.applications.some(app => {
      if (app.status !== 'accepted') return false;
      const job = db.jobs.find(j => j.id === app.job_id);
      if (!job || (job.status || 'open') !== 'closed') return false;
      return (
        (app.worker_id === t && job.employer_id === a) ||
        (app.worker_id === a && job.employer_id === t)
      );
    });
  },
  listAcceptedChatsForUser(userId) {
    const db = readDb();
    const uid = Number(userId);
    const isWorker = (db.users.find(u => u.id === uid) || {}).role === 'worker';
    const chats = [];
    if (isWorker) {
      db.applications.filter(a => a.worker_id === uid && a.status === 'accepted').forEach(a => {
        const job = db.jobs.find(j => j.id === a.job_id);
        if (!job) return;
        const employer = db.users.find(u => u.id === job.employer_id) || { id: job.employer_id, name: 'Работодатель' };
        const unread = db.messages.filter(m => m.job_id === job.id && m.to_user_id === uid && m.from_user_id === employer.id && !m.read).length;
        chats.push({ job_id: job.id, job_title: job.title, other_user: { id: employer.id, name: employer.name, role: 'employer' }, unread });
      });
    } else {
      // employer
      db.jobs.filter(j => j.employer_id === uid).forEach(job => {
        db.applications.filter(a => a.job_id === job.id && a.status === 'accepted').forEach(a => {
          const worker = db.users.find(u => u.id === a.worker_id) || { id: a.worker_id, name: 'Исполнитель' };
          const unread = db.messages.filter(m => m.job_id === job.id && m.to_user_id === uid && m.from_user_id === worker.id && !m.read).length;
          chats.push({ job_id: job.id, job_title: job.title, other_user: { id: worker.id, name: worker.name, role: 'worker' }, unread });
        });
      });
    }
    // de-duplicate pairs (job_id + other_user.id)
    const key = c => `${c.job_id}:${c.other_user.id}`;
    const map = new Map();
    chats.forEach(c => map.set(key(c), c));
    return Array.from(map.values()).sort((a, b) => b.unread - a.unread || a.job_title.localeCompare(b.job_title));
  },

  // Favorites (user-to-user)
  addFavorite(userId, targetUserId) {
    const db = readDb();
    const exists = db.favorites.find(f => f.user_id === Number(userId) && f.target_user_id === Number(targetUserId));
    if (exists) return exists;
    const fav = { id: nextId(db), user_id: Number(userId), target_user_id: Number(targetUserId), created_at: Date.now() };
    db.favorites.push(fav);
    writeDb(db);
    return fav;
  },
  removeFavorite(userId, targetUserId) {
    const db = readDb();
    const before = db.favorites.length;
    db.favorites = db.favorites.filter(f => !(f.user_id === Number(userId) && f.target_user_id === Number(targetUserId)));
    if (db.favorites.length !== before) writeDb(db);
  },
  isFavorite(userId, targetUserId) {
    const db = readDb();
    return !!db.favorites.find(f => f.user_id === Number(userId) && f.target_user_id === Number(targetUserId));
  },
  listFavorites(userId) {
    const db = readDb();
    return db.favorites
      .filter(f => f.user_id === Number(userId))
      .map(f => ({ ...f, user: db.users.find(u => u.id === f.target_user_id) }))
      .filter(x => !!x.user)
      .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  }
};

module.exports = { Store };

