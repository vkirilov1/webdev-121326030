'use strict';

const express = require('express');

// The JSON body parser, with one limit for the whole API. Each router puts it AFTER its session
// check, so a request without a session is refused with 401 before its body is read (R24, AC-27).
module.exports = express.json({ limit: '10kb' });
