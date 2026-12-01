-- sign-in uses a username (3-64 chars) instead of an email address
ALTER TABLE users RENAME COLUMN email TO username;
ALTER TABLE users RENAME CONSTRAINT users_email_check TO users_username_check;
ALTER TABLE users RENAME CONSTRAINT users_email_key TO users_username_key;
