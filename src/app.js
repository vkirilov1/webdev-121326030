'use strict';

const express = require('express');
const cookieParser = require('cookie-parser');
const path = require('node:path');
const authRoutes = require('./routes/authRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const labRoutes = require('./routes/labRoutes');
const pageRoutes = require('./routes/pageRoutes');
const { DatabaseBusyError } = require('./data/errors');

// Last stop for errors no route answered itself.
// Malformed JSON is the client's mistake (400); a database timeout is temporary (503);
// anything else is ours (500) and its details are logged, never sent.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid request body.' });
  }
  if (err instanceof DatabaseBusyError) {
    return res.status(503).set('Retry-After', '2').json({ error: err.message, code: err.name });
  }
  console.error(err);
  return res.status(500).json({ error: 'Something went wrong.' });
}

function createApp() {
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use(cookieParser());

  app.use('/api/auth', authRoutes);
  app.use('/api/bookings', bookingRoutes);
  app.use('/api/labs', labRoutes);
  app.use(pageRoutes);
  app.use(express.static(path.join(__dirname, '..', 'public'), { index: false }));

  app.use(errorHandler);
  return app;
}

module.exports = { createApp, errorHandler };
