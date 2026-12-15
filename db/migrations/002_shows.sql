-- the starting line-up. Dates are counted from the day the database is created, at night (Asia/Jerusalem).
SET NAMES utf8mb4;
INSERT INTO shows (slug, title_he, title_en, blurb_he, blurb_en, glyph, hue, price, capacity, starts_at)
SELECT s.slug, s.title_he, s.title_en, s.blurb_he, s.blurb_en, s.glyph, s.hue, s.price, s.capacity,
       CONVERT_TZ(DATE_ADD(DATE_ADD(DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', 'Asia/Jerusalem')), INTERVAL s.days DAY), INTERVAL s.hour HOUR), 'Asia/Jerusalem', '+00:00')
FROM (
  SELECT 'fisher-man' AS slug, 'איש הווישרים' AS title_he, 'The Visher Man' AS title_en, 'עומד על הבמה ומנגב את האוויר בשתי ידיים, שמאלה וימינה, כמו מגבי שמשה קדמית. אף אחד לא יודע על מה. כולם מסתכלים.' AS blurb_he, 'One man, two arms, wiping the air left and right like windshield wipers. Nobody knows why. Nobody looks away.' AS blurb_en, 'FISH' AS glyph, 200 AS hue, 60 AS price, 40 AS capacity, 3 AS days, 21 AS hour
  UNION ALL
  SELECT 'lebron',       'לברון ג''יימס: מופע חי',   'LeBron James Live',         'You are my sunshine. איש אחד, מיקרופון אחד, תו אחד ארוך מאוד.', 'You are my sunshine. One man, one microphone, one very long note.', 'LBJ',  40, 250, 20,  5, 22
  UNION ALL
  SELECT 'kid-67',       'הילד של 67',               'The 67 Kid',                'שש. שבע. כל האולם עושה את התנועה. אף אחד לא זוכר למה.', 'Six. Seven. The whole room does the hands. Nobody remembers why.', '67',   270,  67, 67,  6, 21
  UNION ALL
  SELECT 'skibidi',      'תזמורת סקיבידי',           'Skibidi Toilet Orchestra',  'שלושים נגנים, שירותים אחד, אפס הסברים.', 'Thirty players, one toilet, zero explanations.', 'SKBD', 150, 120, 30,  9, 22
  UNION ALL
  SELECT 'gigachad',     'ג''יגצ''אד סטנד-אפ',       'Gigachad Stand-Up',         'ערב בדיחות בלי חיוך אחד. הלסת עושה את רוב העבודה.', 'A night of jokes without a single smile. The jaw does most of the work.', 'GIGA',  10,  90, 35, 12, 21
  UNION ALL
  SELECT 'ohio',         'ערב אוהיו',                'Only in Ohio Night',        'דברים שקורים רק באוהיו, על במה, בשידור חי.', 'Things that only happen in Ohio, live on stage.', 'OHIO', 120,  45, 50, 14, 22
  UNION ALL
  SELECT 'rizz',         'מאסטרקלאס ריז',            'Rizz Masterclass',          'לומדים לדבר עם אנשים. קבוצה קטנה, חוסר ביטחון גדול.', 'Learn to talk to people. Small group, big insecurity.', 'RIZZ', 320,  80, 24, 17, 21
  UNION ALL
  SELECT 'sigma-karaoke','קריוקי סיגמה',             'Sigma Karaoke',             'שרים לבד, בלי קהל, בפני כולם.', 'Sing alone, no audience, in front of everyone.', 'Σ',    235,  40, 60, 20, 22
  UNION ALL
  SELECT 'press-f',      'ערב הספד: לחצו F',         'Press F to Pay Respects',   'נפרדים מדברים שהיו לנו: המצלמה הקדמית, האייפוד, השבוע שעבר.', 'We say goodbye to things we had: the iPod, the headphone jack, last week.', 'F',      0,  30, 80, 24, 21
  UNION ALL
  SELECT 'doge',         'החתונה של דוג''',          'The Doge Wedding',          'Much love. Very vows. Wow.', 'Much love. Very vows. Wow.', 'WOW',  50, 110, 45, 30, 22
  UNION ALL
  SELECT 'rickroll',      'ריקרול חי',                   'Rickroll Live',                   'אנחנו מכירים את הכללים, וגם אתם. לעולם לא נוותר עליכם.', 'We know the rules, and so do you. Never gonna give you up.', 'RICK',  355,  35, 70,  4, 21
  UNION ALL
  SELECT 'among-us',      'ישיבת חירום: אמונג אס',       'Among Us Emergency Meeting',      'מישהו כאן חשוד. אף אחד לא רואה כלום. הצבעה בכניסה.', 'Someone in this room is sus. Nobody saw anything. Voting at the door.', 'SUS',   350,  55, 40,  8, 22
  UNION ALL
  SELECT 'bing-chilling', 'בינג צ''ילינג',                'Bing Chilling Live',              'גלידה, עוד גלידה, ומופע שלם של אדם שלא מבין למה אתם צוחקים.', 'Ice cream, more ice cream, and a full show by a man who does not know why you are laughing.', 'ICE',   190, 100, 30, 10, 21
  UNION ALL
  SELECT 'nyan-cat',      'תזמורת נייאן קאט',            'Nyan Cat Orchestra',              'חתול אחד, קשת אחת, לופ אחד שלא נגמר. חבשו אוזניות.', 'One cat, one rainbow, one loop that never ends. Bring earplugs.', 'NYAN', 300,  50, 45, 13, 22
  UNION ALL
  SELECT 'this-is-fine',  'זה בסדר: סמינר בטיחות אש',    'This Is Fine: Fire Safety Seminar','יושבים בחדר בוער ושותים קפה. מומחה מסביר למה הכל בסדר.', 'We sit in a burning room and drink coffee. An expert explains why everything is fine.', 'FINE',  20,  45, 55, 15, 21
  UNION ALL
  SELECT 'shrek',         'שרק הוא אהבה',                'Shrek Is Love Karaoke',           'ערב קריוקי של שרק בלבד. כל השכבות. כולל הביצה.', 'A Shrek-only karaoke night. All the layers, onions included.', 'OGRE', 105,  60, 60, 18, 22
  UNION ALL
  SELECT 'trollface',     'ערב טרולפייס',                'Trollface Stand-Up',              'בדיחות ישנות עם חיוך רחב מדי. בסוף תגידו Problem?', 'Old jokes with a smile that is too wide. At the end, you will say: Problem?', 'TROLL',  75,  50, 38, 21, 21
  UNION ALL
  SELECT 'big-chungus',   'ביג צ''אנגוס בהופעה',         'Big Chungus Live',                'ארנב אחד גדול מאוד על הבמה. לא יודעים למה. לא שואלים.', 'One very large rabbit on stage. Nobody knows why. Nobody asks.', 'CHUNG', 130,  85, 25, 23, 22
  UNION ALL
  SELECT 'baby-shark',    'בייבי שארק מטאל',             'Baby Shark Metal Night',          'דו דו דו דו, אבל עם דיסטורשן וגיטרות של 17 אינץ''.', 'Doo doo doo doo, now with distortion and a lot of eyeliner.', 'DOO',  210,  70, 50, 27, 21
  UNION ALL
  SELECT 'distracted',    'החבר המוסח: המחזמר',          'Distracted Boyfriend: The Musical','שלושה שחקנים, מבט אחד לא נכון, שנים עשר שירים על חרטה.', 'Three actors, one wrong look, twelve songs about regret.', 'HMM',  280, 120, 28, 31, 22
  UNION ALL
  SELECT 'sad-violin',    'שעת הכינור העצוב',            'Sad Violin Hour',                 'כינור אחד, תקלה קטנה אחת, שעה שלמה של נגינה עצובה בלי סיבה.', 'One violin, one tiny mistake, a full hour of sad playing for no reason.', 'SAD',  225,  40, 45, 36, 21
  UNION ALL
  SELECT 'skill-issue',   'ערב סקיל איישו',              'Skill Issue Open Mic',            'במה פתוחה לכל מי שהפסיד. הקהל מחזיר רק שתי מילים.', 'An open mic for anyone who lost. The crowd replies with two words only.', 'L',     165,  25, 80, 40, 22
) AS s;
