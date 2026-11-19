'use strict';

const express = require('express');
const labService = require('../services/labService');
const { requireAuth } = require('../middleware/requireAuth');

const router = express.Router();

router.get('/', requireAuth, async (req, res, next) => {
  try {
    res.json({ labs: await labService.listLabs() });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
