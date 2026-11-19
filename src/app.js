'use strict';

const express = require('express');
const cookieParser = require('cookie-parser');
const path = require('node:path');
const authRoutes = require('./routes/authRoutes');
const labRoutes = require('./routes/labRoutes');
const pageRoutes = require('./routes/pageRoutes');

function createApp() {
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use(cookieParser());

  app.use('/api/auth', authRoutes);
  app.use('/api/labs', labRoutes);
  app.use(pageRoutes);
  app.use(express.static(path.join(__dirname, '..', 'public'), { index: false }));

  // Malformed JSON is the client's mistake; anything else is ours and is not leaked.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid request body.' });
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  });

  return app;
}

module.exports = { createApp };
