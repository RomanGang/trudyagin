'use strict';

const express = require('express');
const { Store } = require('../store');
const multer = require('multer');
const path = require('path');

const router = express.Router();

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, './public/uploads/')
  },
  filename: function (req, file, cb) {
    cb(null, file.fieldname + '-' + Date.now() + path.extname(file.originalname));
  }
});

const upload = multer({
  storage: storage,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB limit
  fileFilter: function (req, file, cb) {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowed.includes(ext)) {
      req._fileFilterError = 'Недопустимый тип файла';
      return cb(null, false);
    }
    cb(null, true);
  }
});

function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect('/auth/login');
  next();
}

function validateProfile(body){
  const value = { ...body };
  const errors = [];
  if (!value.name || String(value.name).trim().length < 2) errors.push('name');
  value.phone = String(value.phone || '').slice(0, 30);
  value.about = String(value.about || '').slice(0, 2000);
  value.skills = String(value.skills || '').slice(0, 1000);
  value.city = String(value.city || '').slice(0, 120);
  return { value, error: errors.length ? { details: errors.map(f=>({ message: f })) } : null };
}

router.get('/:id', (req, res) => {
  const user = Store.getUserById(req.params.id);
  if (!user) return res.status(404).render('404', { title: 'Не найдено' });
  const reviews = Store.listReviews(user.id);
  const myJobs = user.role === 'employer' ? Store.listJobsByEmployer(user.id) : [];
  const myApps = user.role === 'worker' ? Store.listApplicationsByWorker(user.id) : [];
  const favorites = Store.listFavorites(user.id);
  const isFavorite = req.session.user ? Store.isFavorite(req.session.user.id, user.id) : false;
  const canReview = (req.session.user && req.session.user.id !== user.id)
    ? Store.canReview(req.session.user.id, user.id)
    : false;
  res.render('profiles/show', { title: user.name, user, reviews, myJobs, myApps, favorites, isFavorite, canReview });
});

router.get('/me/edit', requireAuth, (req, res) => {
  const user = Store.getUserById(req.session.user.id);
  const versions = Store.listUserVersions(req.session.user.id, 20);
  res.render('profiles/edit', { title: 'Редактировать профиль', user, versions });
});

router.post('/me', requireAuth, (req, res) => {
  upload.single('profile_photo')(req, res, function (err) {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? 'Файл слишком большой (макс. 2 МБ)' : 'Ошибка загрузки файла';
      req.session.flash = { type: 'danger', message };
      return res.redirect('/profiles/me/edit');
    }
    const v = validateProfile(req.body);
    if (v.error) {
      req.session.flash = { type: 'danger', message: 'Заполните корректно имя' };
      return res.redirect('/profiles/me/edit');
    }
    const { name, phone, about, skills, city } = v.value;
    if (req._fileFilterError) {
      req.session.flash = { type: 'danger', message: req._fileFilterError };
      return res.redirect('/profiles/me/edit');
    }
    const profile_photo = req.file ? `/uploads/${req.file.filename}` : req.session.user.profile_photo || '';
    const notify_email = !!req.body.notify_email;
    const notify_push = !!req.body.notify_push;
    Store.updateUser(req.session.user.id, { name, phone: phone || '', about: about || '', skills: skills || '', city: city || '', profile_photo: profile_photo || '', notify_email, notify_push });
    req.session.user.name = name;
    req.session.user.profile_photo = profile_photo;
    res.redirect(`/profiles/${req.session.user.id}`);
  });
});

// Restore profile version
router.post('/:id/restore/:versionId', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (id !== req.session.user.id) return res.status(403).render('404', { title: 'Не найдено' });
  try {
    Store.restoreUserVersion(id, req.params.versionId);
    req.session.flash = { type: 'success', message: 'Профиль восстановлен' };
  } catch (e) {
    req.session.flash = { type: 'danger', message: 'Не удалось восстановить версию' };
  }
  res.redirect('/profiles/me/edit');
});

router.get('/:id/my-jobs', requireAuth, (req, res) => {
  const user = Store.getUserById(req.params.id);
  if (!user || user.role !== 'employer' || user.id !== req.session.user.id) return res.status(404).render('404', { title: 'Не найдено' });
  const myJobs = Store.listJobsByEmployer(user.id);
  res.render('profiles/my-jobs', { title: 'Мои заявки', user, myJobs });
});

router.get('/:id/my-applications', requireAuth, (req, res) => {
  const user = Store.getUserById(req.params.id);
  if (!user || user.role !== 'worker' || user.id !== req.session.user.id) return res.status(404).render('404', { title: 'Не найдено' });
  const myApps = Store.listApplicationsByWorker(user.id);
  res.render('profiles/my-applications', { title: 'Мои отклики', user, myApps });
});

// Favorites
function toggleFavorite(add) {
  return (req, res) => {
    if (!req.session.user) return res.redirect('/auth/login');
    if (Number(req.params.id) === req.session.user.id) return res.redirect(`/profiles/${req.params.id}`);
    if (add) {
      Store.addFavorite(req.session.user.id, Number(req.params.id));
      req.session.flash = { type: 'success', message: 'Добавлено в избранные' };
    } else {
      Store.removeFavorite(req.session.user.id, Number(req.params.id));
      req.session.flash = { type: 'success', message: 'Удалено из избранных' };
    }
    res.redirect(`/profiles/${req.params.id}`);
  }
}

router.post('/:id/favorite', toggleFavorite(true));
router.get('/:id/favorite', toggleFavorite(true));

router.post('/:id/unfavorite', toggleFavorite(false));
router.get('/:id/unfavorite', toggleFavorite(false));

module.exports = router;

