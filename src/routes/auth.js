'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { Store } = require('../store');
let Joi;
try { Joi = require('joi'); } catch(e) { Joi = null; }

const router = express.Router();

router.get('/register', (req, res) => {
  res.render('auth/register', { title: 'Регистрация' });
});

router.post('/register', (req, res) => {
  const schema = (Joi && typeof Joi.object === 'function' && typeof Joi.string === 'function') ? Joi.object({
    role: Joi.string().valid('worker','employer').required(),
    name: Joi.string().min(2).max(80).required(),
    email: Joi.string().email().max(120).required(),
    phone: Joi.string().allow(''),
    company: Joi.string().allow(''),
    city: Joi.string().allow(''),
    gender: Joi.string().allow(''),
    age: Joi.number().integer().min(16).max(100).allow(null,''),
    password: Joi.string().min(6).max(200).required(),
    about: Joi.string().allow(''),
    skills: Joi.alternatives().try(Joi.array().items(Joi.string()), Joi.string().allow(''))
  }) : null;

  const body = { ...req.body, skills: req.body['skills[]'] || req.body.skills || '' };
  let value = body;
  if (Array.isArray(value.skills)) value.skills = value.skills.join(', ');
  if (schema) {
    const v = schema.validate(value, { abortEarly: true, stripUnknown: true });
    if (v.error) {
      req.session.flash = { type: 'danger', message: 'Проверьте корректность полей (email, имя, пароль)' };
      return res.redirect('/auth/register');
    }
    value = v.value;
  } else if (!value.role || !value.name || !value.email || !value.password) {
    req.session.flash = { type: 'danger', message: 'Заполните обязательные поля' };
    return res.redirect('/auth/register');
  }

  try {
    const passwordHash = bcrypt.hashSync(value.password, 10);
    const user = Store.createUser({
      role: value.role,
      name: value.name,
      email: value.email,
      phone: value.phone || '',
      company: value.company || '',
      city: value.city || '',
      gender: value.gender || '',
      age: value.age ? Number(value.age) : null,
      password_hash: passwordHash,
      about: value.about || '',
      skills: value.skills || ''
    });
    req.session.regenerate((err) => {
      if (err) {
        req.session.flash = { type: 'danger', message: 'Ошибка сессии' };
        return res.redirect('/auth/register');
      }
      req.session.user = { id: user.id, role: user.role, name: user.name, email: user.email };
      res.redirect('/');
    });
  } catch (e) {
    req.session.flash = { type: 'danger', message: 'Пользователь с таким email уже существует' };
    return res.redirect('/auth/register');
  }
});

router.get('/login', (req, res) => {
  res.render('auth/login', { title: 'Вход' });
});

router.post('/login', (req, res) => {
  const { email, password } = req.body;
  const user = Store.getUserByEmail(email);
  if (!user) {
    req.session.flash = { type: 'danger', message: 'Неверный email или пароль' };
    return res.redirect('/auth/login');
  }
  const ok = bcrypt.compareSync(password, user.password_hash);
  if (!ok) {
    req.session.flash = { type: 'danger', message: 'Неверный email или пароль' };
    return res.redirect('/auth/login');
  }
  req.session.regenerate((err) => {
    if (err) {
      req.session.flash = { type: 'danger', message: 'Ошибка сессии' };
      return res.redirect('/auth/login');
    }
    req.session.user = { id: user.id, role: user.role, name: user.name, email: user.email };
    if ((req.headers['accept'] || '').includes('application/json')) return res.json({ ok:true, user: req.session.user });
    res.redirect('/');
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/');
  });
});

module.exports = router;

