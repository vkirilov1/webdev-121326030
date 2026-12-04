'use strict';

const express = require('express');
const path = require('node:path');
const { requireAuthPage, requireAdminPage, requireStudentPage } = require('../middleware/requireAuth');

const router = express.Router();
const publicDir = path.join(__dirname, '..', '..', 'public');

// The address on its own: the lab list, which sends a visitor on to /login.
router.get('/', (req, res) => {
  res.redirect('/labs');
});

router.get('/login', (req, res) => {
  res.sendFile(path.join(publicDir, 'login.html'));
});

// Public, like /login: creating an account needs no session (AC-2).
router.get('/register', (req, res) => {
  res.sendFile(path.join(publicDir, 'register.html'));
});

// Both spellings are guarded, so the static folder cannot serve the page around the guard.
router.get(['/labs', '/labs.html'], requireAuthPage, (req, res) => {
  res.sendFile(path.join(publicDir, 'labs.html'));
});

router.get(['/bookings', '/bookings.html'], requireAuthPage, requireStudentPage, (req, res) => {
  res.sendFile(path.join(publicDir, 'bookings.html'));
});

// Signed out: /login. Signed in but not an admin: back to /labs.
router.get(['/admin', '/admin.html'], requireAuthPage, requireAdminPage, (req, res) => {
  res.sendFile(path.join(publicDir, 'admin.html'));
});

module.exports = router;
