'use strict';

// Reads the request, calls the booking service, turns the result or error into a status code.
// No booking rule lives here.

const express = require('express');
const bookingService = require('../services/bookingService');
const { requireAuth } = require('../middleware/requireAuth');
const { sendServiceError } = require('./httpErrors');

const router = express.Router();

// 401 for every booking route, cancelling included, before anything is read or checked (AC-27).
router.use(requireAuth);

// POST /api/bookings { labSessionId } -> 201 | 400 | 401 | 404 | 409 | 503
router.post('/', async (req, res, next) => {
  try {
    const labSessionId = req.body ? req.body.labSessionId : undefined;
    const booking = await bookingService.createBooking(req.user.id, labSessionId);
    res.status(201).json({ booking });
  } catch (err) {
    sendServiceError(res, err, next);
  }
});

// GET /api/bookings -> 200 | 401: the signed-in student's own bookings only
router.get('/', async (req, res, next) => {
  try {
    res.json({ bookings: await bookingService.listMyBookings(req.user.id) });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/bookings/:id -> 204 | 400 | 401 | 403 | 404 | 409 | 503
// Only digits become a number; anything else ("abc", "1.5", "-1") reaches the service as NaN
// and is refused there with 400, so the rule stays in one place.
router.delete('/:id', async (req, res, next) => {
  try {
    const bookingId = /^\d+$/.test(req.params.id) ? Number(req.params.id) : NaN;
    await bookingService.cancelBooking(req.user.id, bookingId);
    res.status(204).end();
  } catch (err) {
    sendServiceError(res, err, next);
  }
});

module.exports = router;
