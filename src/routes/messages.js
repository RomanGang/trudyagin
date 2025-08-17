'use strict';

const express = require('express');
const { Store } = require('../store');
const multer = require('multer');
const path = require('path');
const { publishToUser, publishToUsers } = require('../sse');

const router = express.Router();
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
  if (!req.session.user) return res.redirect('/auth/login');
  next();
}

// Lightweight API: unread counter
router.get('/api/unread-count', (req, res) => {
  try {
    if (!req.session.user) return res.json({ unread: 0, now: Date.now() });
    const unread = Store.countUnread(req.session.user.id);
    return res.json({ unread, now: Date.now() });
  } catch (e) {
    return res.json({ unread: 0, now: Date.now() });
  }
});

router.get('/', requireAuth, (req, res) => {
  let threads = Store.listConversations(req.session.user.id);
  const q = String(req.query.q || '').trim().toLowerCase();
  const only = String(req.query.only || '').trim(); // unread
  const role = String(req.query.role || '').trim(); // worker|employer

  if (q) {
    threads = threads.filter(t => {
      const name = (t.other && t.other.name || '').toLowerCase();
      const last = (t.last && (t.last.text || '').toLowerCase()) || '';
      return name.includes(q) || last.includes(q);
    });
  }
  if (only === 'unread') {
    threads = threads.filter(t => t.unread && t.unread > 0);
  }
  if (role === 'worker' || role === 'employer') {
    threads = threads.filter(t => t.other && t.other.role === role);
  }

  const listAcceptedChatsForUser = Store.listAcceptedChatsForUser(req.session.user.id);
  res.render('messages/index', { title: 'Сообщения', threads, listAcceptedChatsForUser, req });
});

router.get('/:otherUserId', requireAuth, (req, res) => {
  const other = Store.getUserById(req.params.otherUserId);
  if (!other) return res.status(404).render('404', { title: 'Не найдено' });
  const messages = Store.listMessagesBetween(req.session.user.id, other.id);
  Store.markConversationAsRead(req.session.user.id, other.id);
  const lastTs = messages.length ? (messages[messages.length - 1].created_at || 0) : 0;
  const lastReadByOther = Store.getLastReadTimestamp(req.session.user.id, other.id);
  const threads = Store.listConversations(req.session.user.id);
  res.render('messages/show', { title: other.name, other, messages, lastTs, lastReadByOther, threads, req });
});

// JSON stream for polling new messages
router.get('/:otherUserId/json', requireAuth, (req, res) => {
  const other = Store.getUserById(req.params.otherUserId);
  if (!other) return res.status(404).json({ error: 'not_found' });
  const after = Number(req.query.after || 0);
  const all = Store.listMessagesBetween(req.session.user.id, other.id);
  const list = after ? all.filter(m => (m.created_at || 0) > after) : all;
  // Mark as read for current user
  Store.markConversationAsRead(req.session.user.id, other.id);
  const lastReadByOther = Store.getLastReadTimestamp(req.session.user.id, other.id);
  const typing = Store.isTyping(other.id, req.session.user.id);
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  return res.json({ messages: list, now: Date.now(), unread: Store.countUnread(req.session.user.id), lastReadByOther, typing });
});

router.post('/:otherUserId', requireAuth, upload.single('file'), (req, res) => {
  const other = Store.getUserById(req.params.otherUserId);
  if (!other) return res.status(404).render('404', { title: 'Не найдено' });
  // allow empty text when file is attached
  const text = ('text' in req.body) ? String(req.body.text || '').trim().slice(0, 2000) : '';
  if (!text) {
    // allow pure attachment messages
    if (!req.file) {
      if ((req.headers['accept'] || '').includes('application/json')) return res.json({ ok: false });
      return res.redirect(`/messages/${other.id}`);
    }
  }
  if (req._fileFilterError) {
    if ((req.headers['accept'] || '').includes('application/json')) return res.status(400).json({ ok:false, error: req._fileFilterError });
    req.session.flash = { type: 'danger', message: req._fileFilterError };
    return res.redirect(`/messages/${other.id}`);
  }
  const msg = Store.sendMessage({ from_user_id: req.session.user.id, to_user_id: other.id, text });
  if (req.file) {
    const url = `/uploads/${req.file.filename}`;
    Store.attachToMessage(msg.id, { url, name: req.file.originalname, type: req.file.mimetype });
  }
  // Push SSE events to both users
  try { publishToUsers([other.id, req.session.user.id], { type: 'message:new', message: msg }); } catch(e){}
  if ((req.headers['accept'] || '').includes('application/json')) return res.json({ ok: true, message: msg });
  res.redirect(`/messages/${other.id}`);
});

// Delete own message (context menu action)
router.delete('/:otherUserId/:messageId', requireAuth, (req, res) => {
  const other = Store.getUserById(req.params.otherUserId);
  if (!other) return res.status(404).json({ ok:false });
  const ok = Store.deleteMessage(req.params.messageId, req.session.user.id);
  try { if (ok) { const { publishToUsers } = require('../sse'); publishToUsers([other.id, req.session.user.id], { type:'message:deleted', id: Number(req.params.messageId) }); }} catch(e){}
  return res.json({ ok });
});

module.exports = router;
// Typing indicator endpoint (ephemeral, no CSRF required as no state persisted)
router.post('/:otherUserId/typing', requireAuth, (req, res) => {
  try {
    const other = Store.getUserById(req.params.otherUserId);
    if (!other) return res.status(404).json({ ok:false });
    Store.setTyping(req.session.user.id, other.id);
    return res.json({ ok:true });
  } catch (e) { return res.json({ ok:true }); }
});

