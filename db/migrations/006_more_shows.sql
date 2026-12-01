-- more shows. Dates are counted from the day this migration runs, at night (Asia/Jerusalem).
INSERT INTO shows (slug, title_he, title_en, blurb_he, blurb_en, glyph, hue, price, capacity, starts_at)
SELECT s.slug, s.title_he, s.title_en, s.blurb_he, s.blurb_en, s.glyph, s.hue, s.price, s.capacity,
       ((date_trunc('day', now() AT TIME ZONE 'Asia/Jerusalem') + make_interval(days => s.days, hours => s.hour)) AT TIME ZONE 'Asia/Jerusalem')
FROM (VALUES
  ('rickroll',      'ריקרול חי',                   'Rickroll Live',                   'אנחנו מכירים את הכללים, וגם אתם. לעולם לא נוותר עליכם.', 'We know the rules, and so do you. Never gonna give you up.', 'RICK',  355,  35, 70,  4, 21),
  ('among-us',      'ישיבת חירום: אמונג אס',       'Among Us Emergency Meeting',      'מישהו כאן חשוד. אף אחד לא רואה כלום. הצבעה בכניסה.', 'Someone in this room is sus. Nobody saw anything. Voting at the door.', 'SUS',   350,  55, 40,  8, 22),
  ('bing-chilling', 'בינג צ''ילינג',                'Bing Chilling Live',              'גלידה, עוד גלידה, ומופע שלם של אדם שלא מבין למה אתם צוחקים.', 'Ice cream, more ice cream, and a full show by a man who does not know why you are laughing.', 'ICE',   190, 100, 30, 10, 21),
  ('nyan-cat',      'תזמורת נייאן קאט',            'Nyan Cat Orchestra',              'חתול אחד, קשת אחת, לופ אחד שלא נגמר. חבשו אוזניות.', 'One cat, one rainbow, one loop that never ends. Bring earplugs.', 'NYAN', 300,  50, 45, 13, 22),
  ('this-is-fine',  'זה בסדר: סמינר בטיחות אש',    'This Is Fine: Fire Safety Seminar','יושבים בחדר בוער ושותים קפה. מומחה מסביר למה הכל בסדר.', 'We sit in a burning room and drink coffee. An expert explains why everything is fine.', 'FINE',  20,  45, 55, 15, 21),
  ('shrek',         'שרק הוא אהבה',                'Shrek Is Love Karaoke',           'ערב קריוקי של שרק בלבד. כל השכבות. כולל הביצה.', 'A Shrek-only karaoke night. All the layers, onions included.', 'OGRE', 105,  60, 60, 18, 22),
  ('trollface',     'ערב טרולפייס',                'Trollface Stand-Up',              'בדיחות ישנות עם חיוך רחב מדי. בסוף תגידו Problem?', 'Old jokes with a smile that is too wide. At the end, you will say: Problem?', 'TROLL',  75,  50, 38, 21, 21),
  ('big-chungus',   'ביג צ''אנגוס בהופעה',         'Big Chungus Live',                'ארנב אחד גדול מאוד על הבמה. לא יודעים למה. לא שואלים.', 'One very large rabbit on stage. Nobody knows why. Nobody asks.', 'CHUNG', 130,  85, 25, 23, 22),
  ('baby-shark',    'בייבי שארק מטאל',             'Baby Shark Metal Night',          'דו דו דו דו, אבל עם דיסטורשן וגיטרות של 17 אינץ''.', 'Doo doo doo doo, now with distortion and a lot of eyeliner.', 'DOO',  210,  70, 50, 27, 21),
  ('distracted',    'החבר המוסח: המחזמר',          'Distracted Boyfriend: The Musical','שלושה שחקנים, מבט אחד לא נכון, שנים עשר שירים על חרטה.', 'Three actors, one wrong look, twelve songs about regret.', 'HMM',  280, 120, 28, 31, 22),
  ('sad-violin',    'שעת הכינור העצוב',            'Sad Violin Hour',                 'כינור אחד, תקלה קטנה אחת, שעה שלמה של נגינה עצובה בלי סיבה.', 'One violin, one tiny mistake, a full hour of sad playing for no reason.', 'SAD',  225,  40, 45, 36, 21),
  ('skill-issue',   'ערב סקיל איישו',              'Skill Issue Open Mic',            'במה פתוחה לכל מי שהפסיד. הקהל מחזיר רק שתי מילים.', 'An open mic for anyone who lost. The crowd replies with two words only.', 'L',     165,  25, 80, 40, 22)
) AS s(slug, title_he, title_en, blurb_he, blurb_en, glyph, hue, price, capacity, days, hour);
