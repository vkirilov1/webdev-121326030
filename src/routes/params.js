'use strict';

// A URL id: only digits become a number. Anything else ("abc", "1.5", "-1") becomes NaN and is
// refused by the service with 400, so the rule for a valid id stays in one place.
function idParam(value) {
  return /^\d+$/.test(value) ? Number(value) : NaN;
}

module.exports = { idParam };
