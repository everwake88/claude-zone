-- The demo clinic from the promo video. Everyone and everything here is fictional.
-- Safe to run again: it fills gaps and leaves edited rows alone.
-- Accounts and sample bookings come from `npm run demo`, which never writes a password here.

insert into public.clinics (slug, name, about, address, settings) values (
  'alnoor', 'مركز النور الطبي',
  'عيادات تخصصية ومعمل تحاليل في مكان واحد.',
  'عمارة النور، الدور التاني، مدينة نصر، القاهرة',
  '{"booking_days_ahead": 21, "booking_lead_minutes": 30, "reminder_hours": [24, 2], "doctor_schedule_time": "08:00"}'
) on conflict (slug) do nothing;

with c as (select id from public.clinics where slug = 'alnoor')
insert into public.specialties (clinic_id, slug, name, keywords, sort)
select c.id, v.slug, v.name, v.keywords, v.sort from c, (values
  ('cardiology', 'القلب والأوعية الدموية', array['قلب', 'ضغط', 'نهجان', 'خفقان', 'ضربات', 'شرايين', 'قسطرة', 'رسم قلب', 'وجع صدر', 'كوليسترول'], 1),
  ('internal', 'الباطنة', array['باطنه', 'سكر', 'معدة', 'قولون', 'كبد', 'غدة', 'سخونية', 'أنيميا', 'دوخة'], 2),
  ('pediatrics', 'الأطفال', array['طفل', 'بيبي', 'رضيع', 'تطعيم', 'كحة', 'سخونية', 'نمو'], 3),
  ('dermatology', 'الجلدية', array['جلد', 'حبوب', 'حب شباب', 'شعر', 'حساسية', 'إكزيما', 'ليزر'], 4),
  ('orthopedics', 'العظام', array['عضم', 'ركبة', 'ضهر', 'كسر', 'مفاصل', 'رقبة', 'غضروف', 'خشونة'], 5)
) v(slug, name, keywords, sort)
on conflict (clinic_id, slug) do nothing;

with s as (select sp.* from public.specialties sp join public.clinics c on c.id = sp.clinic_id where c.slug = 'alnoor')
-- Coming back within two weeks is free here, as «إعادة كشف» says below.
insert into public.doctors (clinic_id, specialty_id, name, title, bio, fee, sort, follow_up_fee)
select s.clinic_id, s.id, v.name, v.title, v.bio, v.fee, v.sort, 0 from s join (values
  ('cardiology', 'د. أحمد سامي', 'استشاري أمراض القلب',
   'بيتابع مرضى الضغط وضعف عضلة القلب وضربات القلب. بيشرح الحالة بالراحة ويرد على كل أسئلتك.', 450, 1),
  ('cardiology', 'د. منى خليل', 'استشاري القلب والأوعية الدموية',
   'بتهتم بالكوليسترول والشرايين ومتابعة القلب أثناء الحمل وبعد الأربعين.', 500, 2),
  ('cardiology', 'د. كريم فؤاد', 'استشاري القسطرة وقلب تداخلي',
   'متخصص في قسطرة القلب والدعامات، ومتابعة الحالات بعد العمليات.', 600, 3),
  ('internal', 'د. هالة منصور', 'استشاري الباطنة والسكر',
   'بتتابع السكر والغدة والضغط، وبتظبط العلاج مع نتايج التحاليل.', 400, 1),
  ('internal', 'د. طارق عبد العزيز', 'أخصائي الباطنة والجهاز الهضمي',
   'المعدة والقولون والكبد، ومتابعة الأنيميا.', 300, 2),
  ('pediatrics', 'د. ياسمين شوقي', 'استشاري طب الأطفال وحديثي الولادة',
   'متابعة النمو والتطعيمات من أول أسبوع، وبتاخد وقتها مع الطفل قبل الكشف.', 350, 1),
  ('pediatrics', 'د. عمر البدري', 'أخصائي طب الأطفال',
   'حساسية الصدر عند الأطفال والكحة والسخونية المتكررة.', 280, 2),
  ('dermatology', 'د. سلمى رشدي', 'استشاري الجلدية',
   'حب الشباب والإكزيما وتساقط الشعر.', 400, 1),
  ('orthopedics', 'د. حسام نجيب', 'استشاري جراحة العظام والمفاصل',
   'خشونة الركبة وآلام الضهر وإصابات الملاعب.', 450, 1)
) v(slug, name, title, bio, fee, sort) on v.slug = s.slug
where not exists (select 1 from public.doctors d where d.clinic_id = s.clinic_id and d.name = v.name);

-- 0 Sunday … 6 Saturday. Friday is off.
insert into public.doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time, slot_minutes)
select d.clinic_id, d.id, w.day, v.from_time::time, v.to_time::time, v.slot
from (values
  ('د. أحمد سامي',      array[6, 1, 3], '17:00', '21:00', 20),
  ('د. أحمد سامي',      array[0, 4],    '11:00', '14:00', 20),
  ('د. منى خليل',       array[0, 2, 4], '16:00', '20:00', 20),
  ('د. منى خليل',       array[6, 3],    '11:00', '14:00', 20),
  ('د. كريم فؤاد',      array[6, 1, 2], '18:00', '22:00', 30),
  ('د. هالة منصور',     array[6, 0, 2, 3], '17:00', '21:00', 20),
  ('د. طارق عبد العزيز', array[6, 1, 2, 4], '10:00', '15:00', 20),
  ('د. ياسمين شوقي',    array[6, 0, 1, 3], '16:00', '20:00', 20),
  ('د. عمر البدري',     array[0, 1, 2, 4], '18:00', '22:00', 15),
  ('د. سلمى رشدي',      array[6, 1, 3], '13:00', '18:00', 15),
  ('د. حسام نجيب',      array[0, 2, 4], '17:00', '21:30', 20)
) v(doctor, days, from_time, to_time, slot)
join public.doctors d on d.name = v.doctor
join public.clinics c on c.id = d.clinic_id and c.slug = 'alnoor'
cross join lateral unnest(v.days) w(day)
on conflict (doctor_id, weekday, start_time) do nothing;

-- The result lines and their normal ranges are samples: the clinic's lab doctor sets its own in «التحاليل».
with c as (select id from public.clinics where slug = 'alnoor')
insert into public.lab_tests (clinic_id, code, name, price, prep_instructions, turnaround_hours, sensitive, fields)
select c.id, v.* from c, (values
  ('FBS', 'سكر صايم', 60, 'صايم من ٨ لـ ١٠ ساعات قبل التحليل. المياه عادي.', 3, false, '[{"label": "", "unit": "mg/dL", "range": "70-99"}]'::jsonb),
  ('PPBS', 'سكر بعد الأكل بساعتين', 60, 'التحليل بعد الأكل بساعتين بالظبط.', 3, false, '[{"label": "", "unit": "mg/dL", "range": "<140"}]'::jsonb),
  ('HBA1C', 'سكر تراكمي', 220, 'مش محتاج صيام.', 24, false, '[{"label": "", "unit": "%", "range": "<5.7"}]'::jsonb),
  ('CBC', 'صورة دم كاملة', 150, 'مش محتاج صيام.', 4, false, '[{"label": "Hemoglobin", "unit": "g/dL", "range": "12-17"}, {"label": "RBC", "unit": "×10⁶/µL", "range": "4.0-5.9"}, {"label": "WBC", "unit": "×10³/µL", "range": "4-11"}, {"label": "Platelets", "unit": "×10³/µL", "range": "150-450"}]'::jsonb),
  ('LIPID', 'دهون الدم والكوليسترول', 260, 'صايم ١٢ ساعة قبل التحليل. المياه عادي.', 6, false, '[{"label": "Total cholesterol", "unit": "mg/dL", "range": "<200"}, {"label": "LDL", "unit": "mg/dL", "range": "<130"}, {"label": "HDL", "unit": "mg/dL", "range": ">40"}, {"label": "Triglycerides", "unit": "mg/dL", "range": "<150"}]'::jsonb),
  ('TSH', 'هرمون الغدة الدرقية', 200, 'مش محتاج صيام. لو بتاخد علاج الغدة، خده بعد سحب العينة.', 24, false, '[{"label": "", "unit": "mIU/L", "range": "0.4-4.0"}]'::jsonb),
  ('CREAT', 'وظايف الكلى (كرياتينين)', 80, 'مش محتاج صيام.', 4, false, '[{"label": "", "unit": "mg/dL", "range": "0.6-1.3"}]'::jsonb),
  ('ALT', 'إنزيمات الكبد', 120, 'مش محتاج صيام.', 4, false, '[{"label": "ALT", "unit": "U/L", "range": "<41"}, {"label": "AST", "unit": "U/L", "range": "<40"}]'::jsonb),
  ('VITD', 'فيتامين د', 550, 'مش محتاج صيام.', 48, false, '[{"label": "", "unit": "ng/mL", "range": "30-100"}]'::jsonb),
  ('URINE', 'تحليل بول كامل', 50, 'عينة أول الصبح أفضل، في كوباية معقمة من المعمل.', 3, false, '[{"label": "pH", "unit": "", "range": "4.5-8"}, {"label": "Protein", "unit": "", "range": "Negative"}, {"label": "Glucose", "unit": "", "range": "Negative"}, {"label": "Pus cells", "unit": "/HPF", "range": "0-5"}, {"label": "RBCs", "unit": "/HPF", "range": "0-2"}]'::jsonb),
  ('HCV', 'فيروس سي', 250, 'مش محتاج صيام. النتيجة بتتسلم في المعمل.', 24, true, '[{"label": "", "unit": "", "range": "Non-reactive"}]'::jsonb),
  ('HIV', 'تحليل نقص المناعة', 300, 'مش محتاج صيام. النتيجة بتتسلم في المعمل.', 24, true, '[{"label": "", "unit": "", "range": "Non-reactive"}]'::jsonb)
) v(code, name, price, prep, hours, sensitive, fields)
on conflict (clinic_id, code) do update set fields = excluded.fields where lab_tests.fields = '[]'::jsonb;

with c as (select id from public.clinics where slug = 'alnoor')
insert into public.services (clinic_id, name, description, price)
select c.id, v.* from c, (values
  ('رسم قلب', 'بيتعمل في نفس يوم الكشف، حوالي عشر دقايق.', 200),
  ('إيكو على القلب', 'موجات صوتية على القلب، حوالي نص ساعة.', 700),
  ('هولتر ٢٤ ساعة', 'جهاز صغير بيسجل ضربات القلب يوم كامل.', 900),
  ('إعادة كشف', 'خلال أسبوعين من الكشف.', 0)
) v(name, description, price)
on conflict (clinic_id, name) do nothing;

with c as (select id from public.clinics where slug = 'alnoor')
insert into public.faqs (clinic_id, question, answer)
select c.id, v.* from c, (values
  ('مواعيد العيادة إيه؟', 'كل يوم من ١٠ الصبح لـ ١٠ بالليل، ما عدا الجمعة.'),
  ('المعمل بيفتح إمتى؟', 'من ٨ الصبح لـ ١٠ بالليل، ما عدا الجمعة.'),
  ('محتاج أجيب معايا إيه؟', 'أي تحاليل أو أشعة قديمة، وأسماء الأدوية اللي بتاخدها.')
) v(question, answer)
on conflict (clinic_id, question) do nothing;
