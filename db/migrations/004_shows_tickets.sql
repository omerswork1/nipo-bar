-- Fake money, shows and tickets. The wallet cap (1000) is enforced by the API on top-ups.
ALTER TABLE users ADD COLUMN balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0);

CREATE TABLE shows (
  id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug      TEXT NOT NULL UNIQUE,
  title_he  TEXT NOT NULL,
  title_en  TEXT NOT NULL,
  blurb_he  TEXT NOT NULL,
  blurb_en  TEXT NOT NULL,
  glyph     TEXT NOT NULL,                        -- big text on the poster
  hue       INTEGER NOT NULL CHECK (hue BETWEEN 0 AND 360),
  price     INTEGER NOT NULL CHECK (price > 0),
  capacity  INTEGER NOT NULL CHECK (capacity > 0),
  starts_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE tickets (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  show_id    BIGINT NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
  price      INTEGER NOT NULL,                    -- what was paid; this is what a sell-back refunds
  status     TEXT NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','sold')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sold_at    TIMESTAMPTZ
);
CREATE INDEX tickets_user_idx ON tickets(user_id) WHERE status = 'valid';
CREATE INDEX tickets_show_idx ON tickets(show_id) WHERE status = 'valid';

-- starter line-up: dates are counted from the day the database is created, always at night (Asia/Jerusalem)
INSERT INTO shows (slug, title_he, title_en, blurb_he, blurb_en, glyph, hue, price, capacity, starts_at)
SELECT s.slug, s.title_he, s.title_en, s.blurb_he, s.blurb_en, s.glyph, s.hue, s.price, s.capacity,
       ((date_trunc('day', now() AT TIME ZONE 'Asia/Jerusalem') + make_interval(days => s.days, hours => s.hour)) AT TIME ZONE 'Asia/Jerusalem')
FROM (VALUES
  ('fisher-man',   'איש הווישרים',                  'The Visher Man',            'עומד ליד המים מאז 2019. עוד לא תפס כלום. הערב הוא מדבר.', 'Standing by the water since 2019. Has not caught a thing. Tonight, he speaks.', 'FISH', 200,  60, 40,  3, 21),
  ('lebron',       'לברון ג''יימס: מופע חי',   'LeBron James Live',         'You are my sunshine. איש אחד, מיקרופון אחד, תו אחד ארוך מאוד.', 'You are my sunshine. One man, one microphone, one very long note.', 'LBJ',  40, 250, 20,  5, 22),
  ('kid-67',       'הילד של 67',               'The 67 Kid',                'שש. שבע. כל האולם עושה את התנועה. אף אחד לא זוכר למה.', 'Six. Seven. The whole room does the hands. Nobody remembers why.', '67',   270,  67, 67,  6, 21),
  ('skibidi',      'תזמורת סקיבידי',           'Skibidi Toilet Orchestra',  'שלושים נגנים, שירותים אחד, אפס הסברים.', 'Thirty players, one toilet, zero explanations.', 'SKBD', 150, 120, 30,  9, 22),
  ('gigachad',     'ג''יגצ''אד סטנד-אפ',       'Gigachad Stand-Up',         'ערב בדיחות בלי חיוך אחד. הלסת עושה את רוב העבודה.', 'A night of jokes without a single smile. The jaw does most of the work.', 'GIGA',  10,  90, 35, 12, 21),
  ('ohio',         'ערב אוהיו',                'Only in Ohio Night',        'דברים שקורים רק באוהיו, על במה, בשידור חי.', 'Things that only happen in Ohio, live on stage.', 'OHIO', 120,  45, 50, 14, 22),
  ('rizz',         'מאסטרקלאס ריז',            'Rizz Masterclass',          'לומדים לדבר עם אנשים. קבוצה קטנה, חוסר ביטחון גדול.', 'Learn to talk to people. Small group, big insecurity.', 'RIZZ', 320,  80, 24, 17, 21),
  ('sigma-karaoke','קריוקי סיגמה',             'Sigma Karaoke',             'שרים לבד, בלי קהל, בפני כולם.', 'Sing alone, no audience, in front of everyone.', 'Σ',    235,  40, 60, 20, 22),
  ('press-f',      'ערב הספד: לחצו F',         'Press F to Pay Respects',   'נפרדים מדברים שהיו לנו: המצלמה הקדמית, האייפוד, השבוע שעבר.', 'We say goodbye to things we had: the iPod, the headphone jack, last week.', 'F',      0,  30, 80, 24, 21),
  ('doge',         'החתונה של דוג''',          'The Doge Wedding',          'Much love. Very vows. Wow.', 'Much love. Very vows. Wow.', 'WOW',  50, 110, 45, 30, 22)
) AS s(slug, title_he, title_en, blurb_he, blurb_en, glyph, hue, price, capacity, days, hour);
