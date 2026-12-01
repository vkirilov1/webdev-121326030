'use strict';

// POST /api/recommendations { request } -> 200 { source, suggestions, notice } | 400 | 401
// The route reads the request and calls the service; which model (if any) answers is decided
// in createApp, so this file knows nothing about a provider.

const express = require('express');
const { requireAuth } = require('../middleware/requireAuth');
const { sendServiceError } = require('./httpErrors');

function recommendationRoutes(recommendService) {
  const router = express.Router();
  router.use(requireAuth);

  router.post('/', async (req, res, next) => {
    try {
      const request = req.body ? req.body.request : undefined;
      res.json(await recommendService.suggestLabs(req.user.id, request));
    } catch (err) {
      sendServiceError(res, err, next);
    }
  });

  return router;
}

module.exports = recommendationRoutes;
