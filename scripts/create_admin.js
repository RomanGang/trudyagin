'use strict';

const path = require('path');
const bcrypt = require('bcryptjs');
const { Store } = require('../src/store');

function usage() {
  console.log('Usage: node scripts/create_admin.js <name> <email> <password>');
  process.exit(1);
}

async function main() {
  const [, , name, email, password] = process.argv;
  if (!name || !email || !password) usage();

  const existing = Store.getUserByEmail(email);
  if (existing) {
    if (existing.role !== 'admin') {
      Store.updateUser(existing.id, { role: 'admin' });
      console.log(`Updated existing user #${existing.id} to admin: ${existing.email}`);
    } else {
      console.log(`User already admin: #${existing.id} ${existing.email}`);
    }
    return;
  }

  const hash = bcrypt.hashSync(password, 10);
  const user = Store.createUser({
    role: 'admin',
    name,
    email,
    password_hash: hash,
    phone: '',
    company: '',
    city: '',
    gender: '',
    age: null,
    about: 'Администратор',
    skills: ''
  });
  console.log(`Created admin #${user.id}: ${user.email}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

