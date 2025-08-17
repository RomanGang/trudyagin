'use strict';

const { Store } = require('../store');

function buildBreadcrumbs(req){
	const items = [{ href: '/', label: 'Главная' }];
	const path = req.path || '/';
	if (path.startsWith('/jobs')) {
		items.push({ href: '/jobs', label: 'Заявки' });
		const m = path.match(/^\/jobs\/(\d+)/);
		if (m) items.push({ href: `/jobs/${m[1]}`, label: `Заявка #${m[1]}` });
		if (/edit$/.test(path) || /\/edit\//.test(path)) items.push({ href: path, label: 'Редактирование' });
		if (/chat\//.test(path)) items.push({ href: path, label: 'Чат' });
	}
	if (path.startsWith('/profiles')) {
		items.push({ href: `/profiles/${(req.session.user||{}).id||''}` || '/profiles', label: 'Профиль' });
		if (/my-jobs/.test(path)) items.push({ href: path, label: 'Мои заявки' });
		if (/my-applications/.test(path)) items.push({ href: path, label: 'Мои отклики' });
	}
	if (path.startsWith('/messages')) {
		items.push({ href: '/messages', label: 'Сообщения' });
	}
	if (path.startsWith('/workers')) items.push({ href: '/workers', label: 'Исполнители' });
	if (path.startsWith('/employers')) items.push({ href: '/employers', label: 'Работодатели' });
	return items;
}

function attachLocals(req, res, next) {
	res.locals.currentUser = req.session.user || null;
	res.locals.flash = req.session.flash || null;
	res.locals.appName = 'Трудягин';
	res.locals.isProd = process.env.NODE_ENV === 'production';
	res.locals.ui = {
		brandPrimary: '#0d6efd',
		brandSecondary: '#ffffff'
	};
	// выбранный город сохраняем в сессии; поддержка дублей (?city=&city=)
	try {
		if (typeof req.query.city !== 'undefined') {
			let v = req.query.city;
			if (Array.isArray(v)) v = v[0];
			v = String(v || '').trim();
			if (v) req.session.selectedCity = v; else delete req.session.selectedCity;
		}
	} catch (e) {}
	res.locals.selectedCity = req.session.selectedCity || '';
	// CSRF token for forms (if csurf is enabled)
	try {
		res.locals.csrfToken = req.csrfToken ? req.csrfToken() : null;
	} catch (e) {
		res.locals.csrfToken = null;
	}
	try {
		res.locals.unreadCount = req.session.user ? Store.countUnread(req.session.user.id) : 0;
	} catch (e) {
		res.locals.unreadCount = 0;
	}
	res.locals.req = req;
	res.locals.currentPath = req.path || '/';
	res.locals.isActivePrefix = (p) => {
		try { return (req.path || '/').startsWith(p); } catch (e) { return false; }
	};
	res.locals.breadcrumbs = buildBreadcrumbs(req);
	req.session.flash = null;
	next();
}

module.exports = { attachLocals };

