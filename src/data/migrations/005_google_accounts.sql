-- Sign in with Google. A Google account is identified by Google's permanent account id ("sub"),
-- not by its email address, which the owner can change at Google.
-- A user who only ever signs in with Google has no password; every user still needs at least one
-- way to sign in.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN google_sub TEXT UNIQUE;
ALTER TABLE users ADD CONSTRAINT users_can_sign_in CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL);
