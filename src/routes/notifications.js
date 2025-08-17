'use strict';

const express = require('express');
const { Store } = require('../store');

const router = express.Router();

function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect('/auth/login');
  next();
}

router.get('/', requireAuth, (req, res) => {
  const list = Store.listNotifications(req.session.user.id, 50);
  res.render('notifications/index', { title: 'Уведомления', list });
});

router.get('/api/unread', (req, res) => {
  try {
    if (!req.session.user) return res.json({ unread: 0 });
    return res.json({ unread: Store.countUnreadNotifications(req.session.user.id) });
  } catch (e) { return res.json({ unread: 0 }); }
});

router.post('/mark-read', requireAuth, (req, res) => {
  try { Store.markNotificationsRead(req.session.user.id); } catch (e) {}
  res.redirect('/notifications');
});

module.exports = router;

