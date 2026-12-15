-- MySQL 8.4 schema. Times are UTC (DATETIME), the API converts to Asia/Jerusalem for display.
CREATE TABLE users (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,  -- exact match; the API lower-cases it
  name          VARCHAR(80) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  is_admin      BOOLEAN NOT NULL DEFAULT FALSE,
  balance       INT NOT NULL DEFAULT 0,                                          -- fake money; the API caps top-ups at 1000
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY users_username_key (username),
  CONSTRAINT users_username_check CHECK (username = LOWER(username)),
  CONSTRAINT users_name_check CHECK (CHAR_LENGTH(name) BETWEEN 1 AND 80),
  CONSTRAINT users_balance_check CHECK (balance >= 0)
);

CREATE TABLE sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  user_id    BIGINT NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY sessions_user_idx (user_id),
  CONSTRAINT sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE reservations (
  id           BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id      BIGINT NOT NULL,
  slot_start   DATETIME(3) NOT NULL,
  night        DATE NOT NULL,
  status       VARCHAR(10) NOT NULL DEFAULT 'active',
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  -- one active reservation per person per night: this is NULL once cancelled, and a unique index allows many NULLs
  active_night DATE GENERATED ALWAYS AS (IF(status = 'active', night, NULL)) STORED,
  UNIQUE KEY reservations_one_per_night (user_id, active_night),
  KEY reservations_slot_idx (slot_start, status),
  CONSTRAINT reservations_status_check CHECK (status IN ('active','cancelled')),
  CONSTRAINT reservations_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
-- capacity per slot is enforced by the API under a lock

CREATE TABLE shows (
  id        BIGINT AUTO_INCREMENT PRIMARY KEY,
  slug      VARCHAR(64) NOT NULL,
  title_he  VARCHAR(200) NOT NULL,
  title_en  VARCHAR(200) NOT NULL,
  blurb_he  VARCHAR(500) NOT NULL,
  blurb_en  VARCHAR(500) NOT NULL,
  glyph     VARCHAR(16) NOT NULL,                       -- big text on the poster
  hue       INT NOT NULL,
  price     INT NOT NULL,
  capacity  INT NOT NULL,
  starts_at DATETIME(3) NOT NULL,
  UNIQUE KEY shows_slug_key (slug),
  CONSTRAINT shows_hue_check CHECK (hue BETWEEN 0 AND 360),
  CONSTRAINT shows_price_check CHECK (price > 0),
  CONSTRAINT shows_capacity_check CHECK (capacity > 0)
);

CREATE TABLE tickets (
  id         BIGINT AUTO_INCREMENT PRIMARY KEY,
  code       VARCHAR(16) NOT NULL,
  user_id    BIGINT NOT NULL,
  show_id    BIGINT NOT NULL,
  price      INT NOT NULL,                              -- what was paid; this is what a refund returns
  status     VARCHAR(10) NOT NULL DEFAULT 'valid',      -- sold = sold back by the buyer, cancelled = cancelled by an admin
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  sold_at    DATETIME(3) NULL,
  UNIQUE KEY tickets_code_key (code),
  KEY tickets_user_idx (user_id, status),
  KEY tickets_show_idx (show_id, status),
  CONSTRAINT tickets_status_check CHECK (status IN ('valid','sold','cancelled')),
  CONSTRAINT tickets_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT tickets_show_fk FOREIGN KEY (show_id) REFERENCES shows(id) ON DELETE CASCADE
);
