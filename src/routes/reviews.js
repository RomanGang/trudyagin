'use strict';

const express = require('express');
const { Store } = require('../store');

const router = express.Router();

function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect('/auth/login');
  next();
}

router.post('/:targetUserId', requireAuth, (req, res) => {
  const { q_quality, q_speed, q_communication, text } = req.body;
  const rq = Math.max(1, Math.min(5, Number(q_quality || 0)));
  const rs = Math.max(1, Math.min(5, Number(q_speed || 0)));
  const rc = Math.max(1, Math.min(5, Number(q_communication || 0)));
  const ratingNum = Math.round(((rq + rs + rc) / 3) * 10) / 10;
  // allow only if есть принятая заявка и работа закрыта между автором и таргетом
  const allowed = Store.canReview(req.session.user.id, Number(req.params.targetUserId));
  if (!allowed) {
    req.session.flash = { type: 'warning', message: 'Отзыв можно оставить после выполненной и закрытой работы' };
    return res.redirect(`/profiles/${req.params.targetUserId}`);
  }
  Store.createReview({
    author_id: req.session.user.id,
    target_user_id: Number(req.params.targetUserId),
    rating: ratingNum,
    text: text || '',
    rating_quality: rq,
    rating_speed: rs,
    rating_communication: rc
  });

  res.redirect(`/profiles/${req.params.targetUserId}`);
});

module.exports = router;

