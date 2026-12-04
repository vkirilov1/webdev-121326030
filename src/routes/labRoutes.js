'use strict';

const express = require('express');
const labService = require('../services/labService');
const { requireAuth, requireAdmin } = require('../middleware/requireAuth');
const { sendServiceError } = require('./httpErrors');
const { idParam } = require('./params');

const jsonBody = require('./jsonBody');

const router = express.Router();

// 401 before anything else, for every lab route.
router.use(requireAuth);
router.use(jsonBody); // only after the session check: 401 before the body is read

// GET /api/labs -> 200: every signed-in user.
router.get('/', async (req, res, next) => {
  try {
    res.json({ labs: await labService.listLabs() });
  } catch (err) {
    next(err);
  }
});

// The rest change sessions: admins only (403 for everyone else, before the body is read).

// POST /api/labs { name, date, startTime, endTime, capacity } -> 201 | 400 | 401 | 403 | 409
router.post('/', requireAdmin, async (req, res, next) => {
  try {
    res.status(201).json({ lab: await labService.createLab(req.body, { caller: req.user }) });
  } catch (err) {
    sendServiceError(res, err, next);
  }
});

// PUT /api/labs/:id { name, date, startTime, endTime, capacity } -> 200 | 400 | 401 | 403 | 404 | 409
router.put('/:id', requireAdmin, async (req, res, next) => {
  try {
    res.json({ lab: await labService.updateLab(idParam(req.params.id), req.body, { caller: req.user }) });
  } catch (err) {
    sendServiceError(res, err, next);
  }
});

// DELETE /api/labs/:id -> 200 { deleted } | 400 | 401 | 403 | 404
// 200 with a body rather than 204: the admin is told how many bookings went with the session.
router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    res.json({ deleted: await labService.deleteLab(idParam(req.params.id), { caller: req.user }) });
  } catch (err) {
    sendServiceError(res, err, next);
  }
});

module.exports = router;
