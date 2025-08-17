'use strict';

const express = require('express');
const { Store } = require('../store');

const router = express.Router();

function requireAdmin(req, res, next) {
  try {
    const user = req.session.user || null;
    if (!user || user.role !== 'admin') {
      return res.status(403).render('500', { title: 'Доступ запрещён' });
    }
    return next();
  } catch (e) {
    return res.status(403).render('500', { title: 'Доступ запрещён' });
  }
}

router.get('/', requireAdmin, (req, res) => {
  const usersCount = (Store.getAllUsers() || []).length;
  const jobsCount = (Store.listJobs({ status: 'all' }) || []).length;
  const latestJobs = Store.listLatestJobs(10);
  res.render('admin/index', { title: 'Админка', usersCount, jobsCount, latestJobs });
});

router.get('/jobs', requireAdmin, (req, res) => {
  const filters = {};
  const status = String(req.query.status || 'all');
  if (status) filters.status = status;
  const items = Store.listJobs(filters);
  res.render('admin/jobs', { title: 'Модерация заявок', items, status });
});

router.post('/jobs/:id/delete', requireAdmin, (req, res) => {
  try {
    Store.deleteJob(req.params.id);
    req.session.flash = { type: 'success', message: 'Заявка удалена' };
  } catch (e) {
    req.session.flash = { type: 'danger', message: 'Не удалось удалить заявку' };
  }
  res.redirect('/admin/jobs');
});

module.exports = router;

