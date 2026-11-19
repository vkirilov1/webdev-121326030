CREATE TABLE lab_sessions (
  id           SERIAL PRIMARY KEY,
  name         TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  session_date DATE    NOT NULL,
  start_time   TIME    NOT NULL,
  end_time     TIME    NOT NULL,
  capacity     INTEGER NOT NULL CHECK (capacity > 0),
  CHECK (end_time > start_time),
  UNIQUE (name, session_date, start_time)
);
