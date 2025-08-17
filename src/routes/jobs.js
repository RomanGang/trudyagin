'use strict';

const express = require('express');
const { Store } = require('../store');
const multer = require('multer');
const path = require('path');
let Joi;
try { Joi = require('joi'); } catch (e) {
  Joi = null;
}

const router = express.Router();

// Upload config for job chat attachments (reuse rules from messages)
const upload = multer({
  dest: path.join(__dirname, '..', '..', 'public', 'uploads'),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = [
      'image/jpeg','image/png','image/webp','image/gif',
      'application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ];
    if (!allowed.includes(file.mimetype)) {
      req._fileFilterError = 'Недопустимый тип файла';
      return cb(null, false);
    }
    cb(null, true);
  }
});

function requireAuth(req, res, next) {
  if (!req.session.user) {
    req.session.flash = { type: 'warning', message: 'Для этого действия необходим вход' };
    return res.redirect('/auth/login');
  }
  next();
}

let jobSchema = null;
try {
  if (Joi && typeof Joi.object === 'function' && typeof Joi.string === 'function') {
    jobSchema = Joi.object({
      title: Joi.string().min(3).max(120).required(),
      category: Joi.string().min(2).max(60).required(),
      description: Joi.string().min(10).max(5000).required(),
      location: Joi.string().allow('').max(120),
      city: Joi.string().allow('').max(120),
      district: Joi.string().allow('').max(120),
      schedule: Joi.string().valid('daily','weekly','one-time').default('one-time'),
      headcount: Joi.number().integer().min(1).max(100).default(1),
      rate_hour: Joi.number().min(0).allow(null, ''),
      rate_shift: Joi.number().min(0).allow(null, ''),
      work_date: Joi.string().allow(''),
      work_time_start: Joi.string().allow(''),
      work_time_end: Joi.string().allow(''),
      status: Joi.string().valid('open','closed').optional()
    });
  }
} catch (e) { jobSchema = null; }

function validateJob(body) {
  if (jobSchema) return jobSchema.validate(body, { abortEarly:false, stripUnknown:true });
  // Минимальная проверка без Joi
  const errors = [];
  const value = { ...body };
  if (!value.title || String(value.title).trim().length < 3) errors.push('title');
  if (!value.category) errors.push('category');
  if (!value.description || String(value.description).trim().length < 10) errors.push('description');
  value.headcount = Number(value.headcount || 1);
  if (Number.isNaN(value.headcount) || value.headcount < 1) value.headcount = 1;
  value.rate_hour = value.rate_hour ? Number(value.rate_hour) : null;
  value.rate_shift = value.rate_shift ? Number(value.rate_shift) : null;
  return { value, error: errors.length ? { details: errors.map(f=>({ message: f })) } : null };
}

router.get('/', (req, res) => {
  const { q, category, schedule, status, district, sort, rate_type, rate_min, rate_max, when, page } = req.query;
  let cityParam = req.query.city;
  if (Array.isArray(cityParam)) cityParam = cityParam[0];
  const effectiveCity = (typeof req.query.city !== 'undefined')
    ? String(cityParam || '').trim() // explicit override, even if empty -> reset
    : String(req.session.selectedCity || '').trim();
  const data = Store.searchJobs({ q, category, schedule, status, city: effectiveCity || undefined, district: district || '', sort, rate_type, rate_min, rate_max, when }, Number(page||1), 24);
  const cities = Store.listCities('', 1000).map(c => c.name);
  res.render('jobs/index', { title: 'Заявки и подработки', jobs: data.items, pagination: { page: data.page, pages: data.pages, total: data.total, per: data.per }, req, cities });
});

router.get('/new', requireAuth, (req, res) => {
  if (req.session.user.role !== 'employer') {
    req.session.flash = { type: 'danger', message: 'Только работодатели могут публиковать заявки' };
    return res.redirect('/jobs');
  }
  res.render('jobs/new', { title: 'Новая заявка' });
});

// Edit (расположено до показа заявки, чтобы исключить конфликт порядка)
// Основной маршрут редактирования (используем один, альтернативный ниже как алиас)
router.get('/:id/edit', requireAuth, (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job) return res.status(404).render('404', { title: 'Не найдено' });
  if (job.employer_id !== req.session.user.id) {
    req.session.flash = { type: 'danger', message: 'Недостаточно прав для редактирования' };
    return res.redirect(`/jobs/${job.id}`);
  }
  res.render('jobs/edit', { title: 'Редактировать заявку', job });
});

// Альтернативный маршрут на случай конфликтов: /jobs/edit/:id
// Алиас: редирект на основной маршрут
router.get('/edit/:id', (req, res) => {
  return res.redirect(301, `/jobs/${req.params.id}/edit`);
});

router.post('/', requireAuth, (req, res) => {
  if (req.session.user.role !== 'employer') {
    req.session.flash = { type: 'danger', message: 'Только работодатели могут публиковать заявки' };
    return res.redirect('/jobs');
  }
  const v = validateJob(req.body);
  if (v.error) {
    req.session.flash = { type: 'danger', message: 'Заполните корректно обязательные поля' };
    return res.redirect('/jobs/new');
  }
  const { title, category, description, location, city, district, schedule, headcount, rate_hour, rate_shift, work_date, work_time_start, work_time_end } = v.value;
  Store.createJob({ employer_id: req.session.user.id, title, category, description, location: location || '', city: city || '', district: district || '', schedule: schedule || 'one-time', headcount: headcount || 1, rate_hour: rate_hour ? Number(rate_hour) : null, rate_shift: rate_shift ? Number(rate_shift) : null, work_date: work_date || '', work_time_start: work_time_start || '', work_time_end: work_time_end || '' });
  res.redirect('/jobs');
});

router.get('/:id', (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job) return res.status(404).render('404', { title: 'Не найдено' });
  // считаем просмотры (не увеличиваем для автора во избежание шума)
  try { if (!req.session.user || req.session.user.id !== job.employer_id) Store.incrementJobViews(job.id); } catch (e) {}
  const apps = Store.listApplications(job.id);
  const acceptedCount = apps.filter(a => a.status === 'accepted').length;
  const headcount = Number(job.headcount || 1);
  const filled = acceptedCount >= headcount || (job.status || 'open') === 'closed';
  const pendingCount = apps.filter(a => a.status === 'pending').length;
  res.render('jobs/show', { title: job.title, job, apps, acceptedCount, headcount, filled, pendingCount });
});

// Job audit history (employer only)
router.get('/:id/audit', requireAuth, (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job || job.employer_id !== req.session.user.id) {
    req.session.flash = { type: 'danger', message: 'Недостаточно прав' };
    return res.redirect('/jobs');
  }
  const versions = Store.listJobVersions(job.id, 50);
  res.render('jobs/audit', { title: `История изменений: ${job.title}`, job, versions });
});

router.post('/:id/restore/:versionId', requireAuth, (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job || job.employer_id !== req.session.user.id) {
    req.session.flash = { type: 'danger', message: 'Недостаточно прав' };
    return res.redirect('/jobs');
  }
  const restored = Store.restoreJobVersion(job.id, req.params.versionId);
  if (restored) {
    req.session.flash = { type: 'success', message: 'Версия восстановлена' };
  } else {
    req.session.flash = { type: 'danger', message: 'Не удалось восстановить версию' };
  }
  res.redirect(`/jobs/${job.id}`);
});

router.post('/:id', requireAuth, (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job || job.employer_id !== req.session.user.id) {
    req.session.flash = { type: 'danger', message: 'Недостаточно прав' };
    return res.redirect('/jobs');
  }
  const v = validateJob(req.body);
  if (v.error) {
    req.session.flash = { type: 'danger', message: 'Заполните корректно обязательные поля' };
    return res.redirect(`/jobs/edit/${job.id}`);
  }
  const { title, category, description, location, city, district, schedule, headcount, rate_hour, rate_shift, work_date, work_time_start, work_time_end, status } = v.value;
  Store.updateJob(job.id, {
    title: title || job.title,
    category: category || job.category,
    description: description || job.description,
    location: location || '',
    city: city || '',
    district: district || '',
    schedule: schedule || job.schedule,
    headcount: headcount || job.headcount,
    rate_hour: rate_hour ? Number(rate_hour) : null,
    rate_shift: rate_shift ? Number(rate_shift) : null,
    work_date: work_date || '',
    work_time_start: work_time_start || '',
    work_time_end: work_time_end || '',
    status: status || job.status
  });
  req.session.flash = { type: 'success', message: 'Заявка обновлена' };
  res.redirect(`/jobs/${job.id}`);
});

// Delete job
router.post('/:id/delete', requireAuth, (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job || job.employer_id !== req.session.user.id) {
    req.session.flash = { type: 'danger', message: 'Недостаточно прав' };
    return res.redirect('/jobs');
  }
  Store.deleteJob(job.id);
  req.session.flash = { type: 'success', message: 'Заявка удалена' };
  res.redirect(`/profiles/${req.session.user.id}/my-jobs`);
});

// Job-specific chat
router.get('/:id/chat/:otherUserId', requireAuth, (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job) return res.status(404).render('404', { title: 'Не найдено' });
  const other = Store.getUserById(req.params.otherUserId);
  if (!other) return res.status(404).render('404', { title: 'Не найдено' });
  // Only participants of accepted application can access
  const isWorker = req.session.user.role === 'worker' && Store.hasAcceptedForJob(job.id, req.session.user.id) && job.employer_id === other.id;
  const isEmployer = req.session.user.role === 'employer' && job.employer_id === req.session.user.id && Store.hasAcceptedForJob(job.id, other.id);
  if (!(isWorker || isEmployer)) {
    req.session.flash = { type: 'warning', message: 'Чат доступен после одобрения отклика' };
    return res.redirect(`/jobs/${job.id}`);
  }
  const messages = Store.listJobMessages(job.id, req.session.user.id, other.id);
  Store.markJobConversationAsRead(req.session.user.id, other.id, job.id);
  res.render('jobs/chat', { title: `Чат: ${job.title}`, job, other, messages });
});

router.post('/:id/chat/:otherUserId', requireAuth, upload.single('file'), (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job) return res.status(404).render('404', { title: 'Не найдено' });
  const other = Store.getUserById(req.params.otherUserId);
  if (!other) return res.status(404).render('404', { title: 'Не найдено' });
  const isWorker = req.session.user.role === 'worker' && Store.hasAcceptedForJob(job.id, req.session.user.id) && job.employer_id === other.id;
  const isEmployer = req.session.user.role === 'employer' && job.employer_id === req.session.user.id && Store.hasAcceptedForJob(job.id, other.id);
  if (!(isWorker || isEmployer)) {
    req.session.flash = { type: 'warning', message: 'Чат доступен после одобрения отклика' };
    if ((req.headers['accept'] || '').includes('application/json')) return res.status(403).json({ ok:false, error:'forbidden' });
    return res.redirect(`/jobs/${job.id}`);
  }
  const text = ('text' in req.body) ? String(req.body.text || '').trim().slice(0, 2000) : '';
  if (!text && !req.file) {
    if ((req.headers['accept'] || '').includes('application/json')) return res.json({ ok: false });
    return res.redirect(`/jobs/${job.id}/chat/${other.id}`);
  }
  if (req._fileFilterError) {
    if ((req.headers['accept'] || '').includes('application/json')) return res.status(400).json({ ok:false, error: req._fileFilterError });
    req.session.flash = { type: 'danger', message: req._fileFilterError };
    return res.redirect(`/jobs/${job.id}/chat/${other.id}`);
  }
  const msg = Store.sendMessage({ from_user_id: req.session.user.id, to_user_id: other.id, text, job_id: job.id });
  if (req.file) {
    const url = `/uploads/${req.file.filename}`;
    Store.attachToMessage(msg.id, { url, name: req.file.originalname, type: req.file.mimetype });
  }
  if ((req.headers['accept'] || '').includes('application/json')) return res.json({ ok: true, message: msg });
  req.session.flash = { type: 'success', message: 'Сообщение отправлено' };
  res.redirect(`/jobs/${job.id}/chat/${other.id}`);
});

router.post('/:id/apply', requireAuth, (req, res) => {
  if (req.session.user.role !== 'worker') {
    req.session.flash = { type: 'danger', message: 'Откликаться могут только рабочие' };
    return res.redirect(`/jobs/${req.params.id}`);
  }
  const job = Store.getJob(req.params.id);
  if (!job) {
    req.session.flash = { type: 'danger', message: 'Заявка не найдена' };
    return res.redirect('/jobs');
  }
  if ((job.status || 'open') !== 'open') {
    req.session.flash = { type: 'warning', message: 'Заявка закрыта, откликаться нельзя' };
    return res.redirect(`/jobs/${req.params.id}`);
  }
  const { cover_letter } = req.body;
  try {
    Store.createApplication({ job_id: Number(req.params.id), worker_id: req.session.user.id, cover_letter: cover_letter || '' });
    req.session.flash = { type: 'success', message: 'Отклик отправлен' };
  } catch (e) {
    req.session.flash = { type: 'warning', message: 'Вы уже откликались на эту заявку' };
  }
  res.redirect(`/jobs/${req.params.id}`);
});

router.post('/:id/applications/:appId/status', requireAuth, (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job || job.employer_id !== req.session.user.id) {
    req.session.flash = { type: 'danger', message: 'Недостаточно прав' };
    return res.redirect(`/jobs/${req.params.id}`);
  }
  const { status } = req.body; // accepted or rejected
  if (!['accepted', 'rejected'].includes(status)) {
    req.session.flash = { type: 'danger', message: 'Неверный статус' };
    return res.redirect(`/jobs/${req.params.id}`);
  }
  // Бизнес-ограничения: нельзя принимать, если заявка закрыта или квота набрана
  if (status === 'accepted') {
    const apps = Store.listApplications(job.id);
    const acceptedCount = apps.filter(a => a.status === 'accepted').length;
    const headcount = Number(job.headcount || 1);
    if ((job.status || 'open') !== 'open' || acceptedCount >= headcount) {
      req.session.flash = { type: 'warning', message: 'Набор укомплектован или заявка закрыта' };
      return res.redirect(`/jobs/${req.params.id}`);
    }
  }
  const reason = String(req.body.reason || '').trim();
  const updated = Store.updateApplicationStatus(req.params.id, req.params.appId, status, reason);
  // Уведомление в сообщения
  try {
    const workerId = updated ? updated.worker_id : null;
    if (workerId) {
      const text = status === 'accepted'
        ? `Ваш отклик на "${job.title}" принят`
        : `Ваш отклик на "${job.title}" отклонён${reason ? `: ${reason}` : ''}`;
      Store.sendMessage({ from_user_id: job.employer_id, to_user_id: workerId, text, job_id: job.id });
      try { Store.addNotification({ user_id: workerId, text: (status==='accepted' ? `Принят отклик на «${job.title}»` : `Отклонён отклик на «${job.title}»`), url: `/jobs/${job.id}` }); } catch(e) {}
      req.session.flash = { type: 'success', message: status === 'accepted' ? 'Отклик принят; уведомление отправлено исполнителю' : 'Отклик отклонён; уведомление отправлено исполнителю' };
    }
  } catch (e) {}
  res.redirect(`/jobs/${req.params.id}`);
});

// Manual job close (employer can close when работа выполнена)
router.post('/:id/close', requireAuth, (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job || job.employer_id !== req.session.user.id) {
    req.session.flash = { type: 'danger', message: 'Недостаточно прав' };
    return res.redirect(`/jobs/${req.params.id}`);
  }
  Store.updateJobStatus(req.params.id, 'closed');
  req.session.flash = { type: 'success', message: 'Заявка закрыта' };
  res.redirect(`/jobs/${req.params.id}`);
});

// Массовые действия по откликам
router.post('/:id/applications/bulk/accept', requireAuth, (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job || job.employer_id !== req.session.user.id) {
    req.session.flash = { type: 'danger', message: 'Недостаточно прав' };
    return res.redirect(`/jobs/${req.params.id}`);
  }
  const apps = Store.listApplications(job.id);
  const accepted = apps.filter(a => a.status === 'accepted').length;
  const headcount = Number(job.headcount || 1);
  let slots = Math.max(0, headcount - accepted);
  if ((job.status || 'open') !== 'open' || slots === 0) {
    req.session.flash = { type: 'warning', message: 'Приём недоступен: заявка закрыта или квота заполнена' };
    return res.redirect(`/jobs/${req.params.id}`);
  }
  apps.filter(a => a.status === 'pending').forEach(a => {
    if (slots > 0) {
      Store.updateApplicationStatus(job.id, a.id, 'accepted');
      slots -= 1;
      try { Store.sendMessage({ from_user_id: job.employer_id, to_user_id: a.worker_id, text: `Ваш отклик на "${job.title}" принят`, job_id: job.id }); } catch (e) {}
    }
  });
  req.session.flash = { type: 'success', message: 'Приняли всех доступных до заполнения квоты' };
  res.redirect(`/jobs/${req.params.id}`);
});

router.post('/:id/applications/bulk/reject', requireAuth, (req, res) => {
  const job = Store.getJob(req.params.id);
  if (!job || job.employer_id !== req.session.user.id) {
    req.session.flash = { type: 'danger', message: 'Недостаточно прав' };
    return res.redirect(`/jobs/${req.params.id}`);
  }
  const reason = String(req.body.reason || 'Отказ без указания причины').trim();
  const apps = Store.listApplications(job.id);
  apps.filter(a => a.status === 'pending').forEach(a => {
    Store.updateApplicationStatus(job.id, a.id, 'rejected', reason);
    try { Store.sendMessage({ from_user_id: job.employer_id, to_user_id: a.worker_id, text: `Ваш отклик на "${job.title}" отклонён: ${reason}`, job_id: job.id }); } catch (e) {}
    try { Store.addNotification({ user_id: a.worker_id, text: `Отклонён отклик на «${job.title}»`, url: `/jobs/${job.id}` }); } catch(e) {}
  });
  req.session.flash = { type: 'success', message: 'Отклонены все ожидающие отклики' };
  res.redirect(`/jobs/${req.params.id}`);
});

module.exports = router;

