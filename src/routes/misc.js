'use strict';

const express = require('express');
const { Store } = require('../store');

const router = express.Router();

function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect('/auth/login');
  next();
}

// Global search results
router.get('/search', (req, res) => {
  let cityParam = req.query.city; if (Array.isArray(cityParam)) cityParam = cityParam[0];
  const q = String(req.query.q || '').trim();
  const city = (typeof req.query.city !== 'undefined') ? String(cityParam || '').trim() : String(req.session.selectedCity || '').trim();
  const { globalSearch } = require('../store').Store;
  const data = globalSearch({ q, city }, Number(req.query.page||1), 10);
  res.render('search', { title: 'Поиск', q, city, data });
});

router.get('/', (req, res) => {
  let cityParam = req.query.city;
  if (Array.isArray(cityParam)) cityParam = cityParam[0];
  const city = (typeof req.query.city !== 'undefined')
    ? String(cityParam || '').trim()
    : String(req.session.selectedCity || '').trim();
  const latestJobs = Store.listJobs({ status: 'open', city: city || undefined }).slice(0,12);
  const topWorkers = Store.listWorkers({ city: city || undefined }).slice(0,8);
  const cities = Store.listCities('', 1000).map(c => c.name);
  res.render('home', { title: 'Трудягин — найди работу и исполнителя', latestJobs, topWorkers, cities });
});

router.get('/about', (req, res) => {
  res.render('about', { title: 'О платформе' });
});

// Support → redirect to admin chat
router.get('/support', (req, res) => {
  try {
    if (!req.session.user) return res.redirect('/auth/login');
    const admin = (Store.getAllUsers() || []).find(u => u.role === 'admin');
    if (!admin) {
      req.session.flash = { type: 'warning', message: 'Администратор пока не назначен' };
      return res.redirect('/');
    }
    if (String(admin.id) === String(req.session.user.id)) {
      // если вы админ, открываем список диалогов
      return res.redirect('/messages');
    }
    return res.redirect(`/messages/${admin.id}`);
  } catch (e) {
    return res.redirect('/');
  }
});

router.get('/workers', (req, res) => {
  const { q, category } = req.query;
  let cityParam = req.query.city;
  if (Array.isArray(cityParam)) cityParam = cityParam[0];
  const effectiveCity = (typeof req.query.city !== 'undefined')
    ? String(cityParam || '').trim()
    : String(req.session.selectedCity || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const per = 24;
  const all = Store.listWorkers({ q, category, city: effectiveCity || undefined });
  const start = (page - 1) * per;
  const workers = all.slice(start, start + per);
  const cities = Store.listCities('', 1000).map(c => c.name);
  res.render('workers/index', { title: 'Исполнители', workers, cities, pagination: { page, pages: Math.max(1, Math.ceil(all.length / per)), total: all.length, per }, req });
});

router.get('/employers', (req, res) => {
  const { q } = req.query;
  let cityParam = req.query.city;
  if (Array.isArray(cityParam)) cityParam = cityParam[0];
  const effectiveCity = (typeof req.query.city !== 'undefined')
    ? String(cityParam || '').trim()
    : String(req.session.selectedCity || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const per = 24;
  const all = Store.listEmployers({ q, city: effectiveCity || undefined });
  const start = (page - 1) * per;
  const employers = all.slice(start, start + per);
  const cities = Store.listCities('', 1000).map(c => c.name);
  res.render('employers/index', { title: 'Работодатели', employers, cities, pagination: { page, pages: Math.max(1, Math.ceil(all.length / per)), total: all.length, per }, req });
});

module.exports = router;

