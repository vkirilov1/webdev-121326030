-- A booking ties one student to one lab session. Cancelling keeps the row (status = 'cancelled')
-- so the history stays; only active bookings take a place.
CREATE TABLE bookings (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lab_session_id INTEGER NOT NULL REFERENCES lab_sessions(id) ON DELETE CASCADE,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_at   TIMESTAMPTZ,
  -- cancelled_at is set exactly when the booking is cancelled
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);

-- At most one active booking per student and session (AC-21), even if the service has a bug.
CREATE UNIQUE INDEX bookings_one_active_per_student_session
  ON bookings (user_id, lab_session_id)
  WHERE status = 'active';

-- Counting the taken places of a session is the hot query.
CREATE INDEX bookings_active_by_session
  ON bookings (lab_session_id)
  WHERE status = 'active';
