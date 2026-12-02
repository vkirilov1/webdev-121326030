'use strict';

// "Now" as a Sofia wall-clock time, for comparing with the lab sessions' dates and times,
// which are stored without a time zone and mean Sofia time.
//
// It is spelled out in SQL rather than taken from the connection's TimeZone setting, so it is
// right on any connection: the local Docker database, CI, and Neon's pooled connections, which
// do not pass a per-connection time zone through. now() itself is an absolute instant.
const SOFIA_NOW = "(now() AT TIME ZONE 'Europe/Sofia')";

module.exports = { SOFIA_NOW };
