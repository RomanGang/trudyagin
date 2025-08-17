'use strict';

const { EventEmitter } = require('events');

// Simple per-user SSE hub
const hub = new EventEmitter();
hub.setMaxListeners(0);

// Connections map: userId -> Set(res)
const connections = new Map();

function subscribe(userId, res) {
  const uid = Number(userId);
  if (!connections.has(uid)) connections.set(uid, new Set());
  const set = connections.get(uid);
  set.add(res);

  // Heartbeat every 15s to keep connection alive through proxies
  const hb = setInterval(() => {
    try { res.write(`: ping\n\n`); } catch (e) {}
  }, 15000);

  res.on('close', () => {
    clearInterval(hb);
    try { set.delete(res); } catch(e) {}
    if (set.size === 0) connections.delete(uid);
  });
}

function publishToUser(userId, payload) {
  const uid = Number(userId);
  const set = connections.get(uid);
  if (!set || set.size === 0) return;
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  set.forEach(res => { try { res.write(data); } catch (e) {} });
}

function publishToUsers(userIds, payload) {
  userIds.forEach(uid => publishToUser(uid, payload));
}

module.exports = { subscribe, publishToUser, publishToUsers };

