-- Self-registration (AC-2) creates accounts whose email address nobody has proved they own: the app
-- sends no email. Such an account is marked email_verified = false. When its address is later
-- proved through Google, the account is linked and its unverified password removed (AC-44), so
-- someone who registered another person's address first cannot keep a way in.
-- Every account that exists already was made by the app or the seed, or through Google: verified.
ALTER TABLE users ADD COLUMN email_verified BOOLEAN NOT NULL DEFAULT true;
