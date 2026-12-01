'use strict';

const express = require('express');
const path = require('node:path');
const { requireAuthPage } = require('../middleware/requireAuth');

const router = express.Router();
const publicDir = path.join(__dirname, '..', '..', 'public');

router.get('/login', (req, res) => {
  res.sendFile(path.join(publicDir, 'login.html'));
});

// Both spellings are guarded, so the static folder cannot serve the page around the guard.
router.get(['/labs', '/labs.html'], requireAuthPage, (req, res) => {
  res.sendFile(path.join(publicDir, 'labs.html'));
});

router.get(['/bookings', '/bookings.html'], requireAuthPage, (req, res) => {
  res.sendFile(path.join(publicDir, 'bookings.html'));
});

module.exports = router;
