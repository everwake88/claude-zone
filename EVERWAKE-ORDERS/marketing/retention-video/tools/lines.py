#!/usr/bin/env python3
"""The voice-over lines, scene by scene. Writes script/timing.json (when each line starts, with an
estimated length until the real voice is recorded) and voiceover-lines.txt (what goes into ElevenLabs).

    python3 tools/lines.py

When the recording arrives, put the real length of each line, in seconds, in script/voice.json
({"a": 5.9, "b": 4.2, ...}). Those replace the estimates, and every scene follows.
"""
import json, pathlib, re
here = pathlib.Path(__file__).parent.parent
# scene: [lead-in before the first line, still time after the last one, [(id, text), ...]]
SCENES = [
  ('open',   0.5, 0.35, [('a', 'ده Everwake Orders… حل كامل بيخلي زباين مطعمك يرجعوا تاني. ودي المشكلة اللي بيحلها.')]),
  ('once',   0.3, 0.45, [('b', 'زباين كتير بييجوا المطعم مرة واحدة… ياكلوا، ويدفعوا، ويختفوا.'), ('c', 'والمطعم مش بيسمع عنهم حاجة تاني.')]),
  ('turn',   0.25, 0.45, [('d', 'وإحنا بنغير ده إزاي؟')]),
  ('table',  0.3, 0.35, [('e', 'أحمد دخل المطعم، ولقى QR على الترابيزة… عمل scan.')]),
  ('gift',   0.35, 0.5, [('f', 'وقبل ما الـ menu يفتح، ظهرتله هدية: «بطاطس هدية مننا، في زيارتك الجاية».'),
                         ('g', 'أحمد وافق… كتب اسمه، ورقمه، وعيد ميلاده.'),
                         ('h', 'ووصله code خاص بيه هو بس، صالح أربعتاشر يوم.')]),
  ('nour',   0.35, 0.8, [('i', 'والـ menu طويل؟ مش لازم يقلب فيه كله… يسأل نور، الموظفة الذكية بتاعتك على الـ WhatsApp: «عندكم فراخ؟»'),
                         ('j', 'نور تعرضله أصناف الفراخ كلها، بأسعارها.'),
                         ('k', 'يسألها تاني: «فيه حاجة مش سبايسي؟»… تراجع الـ menu، وترد عليه، وترشحله الأنسب كمان.')]),
  ('order',  0.3, 0.45, [('l', 'أحمد اختار، وطلب من مكانه.'),
                         ('m', 'وبعد الأكل، نسأله: «الأكل كان عامل إيه؟»… ولو مبسوط، يكتب review على Google.')]),
  ('leave',  0.3, 0.45, [('n', 'بس العلاقة مش بتخلص لما يمشي.'),
                         ('o', 'قبل عيد ميلاده بأسبوع، توصله رسالة: «كل سنة وإنت طيب يا أحمد… عاملينلك هدية».')]),
  ('remind', 0.3, 0.45, [('p', 'عدى أسبوع على زيارته، ولسه ما رجعش؟'),
                         ('q', 'نفكره: «أهلا يا أحمد… هديتك لسه مستنياك، وفاضلها سبع أيام».'),
                         ('r', 'وده سبب جديد يخليه يرجع.')]),
  ('back',   0.3, 0.45, [('s', 'رجع، واستخدم الـ code، وخد هديته… وكمان ختم جديد على الـ loyalty card.')]),
  ('friend', 0.3, 0.4,  [('t', 'وبعدها يوصله عرض تاني: «ابعت لصاحبك هدية… ولما يطلب، إنت كمان تاخد هدية».'),
                         ('u', 'أحمد بعت الـ link لصاحبه… صاحبه جه، وبقى زبون جديد، وبدأ نفس الرحلة من الأول.')]),
  ('loop',   0.3, 0.5,  [('v', 'scan واحد… اتحول لعلاقة مستمرة. زيارات بتتكرر، وزبون بيجيب زبون.')]),
  ('end',    0.5, 2.6,  [('w', 'Everwake Orders… scan واحد، وزبون على طول.')]),
]
GAP = 0.4
REAL = json.loads((here / 'script/voice.json').read_text()) if (here / 'script/voice.json').exists() else {}
def est(t):
    words = len(re.findall(r'[^\s…،؟.:«»]+', t.replace('الـ ', 'الـ')))
    return round(words / 2.7 + 0.28 * t.count('…') + 0.12 * len(re.findall('[،؟:]', t)) + 0.25, 2)
t, out = 0.0, []
for sid, lead, tail, lines in SCENES:
    at, L = lead, []
    for i, (lid, text) in enumerate(lines):
        d = REAL.get(lid) or est(text); L.append(dict(id=lid, at=round(at, 2), dur=d, text=text)); at += d + (GAP if i < len(lines) - 1 else 0)
    dur = round(at + tail, 1); out.append(dict(id=sid, start=round(t, 2), duration=dur, lines=L)); t += dur
if __name__ == '__main__':
    (here / 'script/timing.json').write_text(json.dumps(dict(total=round(t, 2), scenes=out), ensure_ascii=False, indent=1))
    (here / 'voiceover-lines.txt').write_text('\n\n'.join(x['text'] for s in out for x in s['lines']) + '\n')
    for s in out: print(f"{s['start']:6.2f} {s['duration']:5.1f} {s['id']:7}", ' | '.join(f"{x['id']}@{x['at']}+{x['dur']}" for x in s['lines']))
    print('total', round(t, 2))
