"""The voice-over, scene by scene, and its timing. Writes script/timing.json and voiceover-lines.txt.
    python3 tools/lines.py

When the recording arrives, put the real length of each line, in seconds, in script/voice.json
({"a": 5.9, "b": 4.2, ...}). Those replace the estimates, and every scene follows.
"""
import json, re, pathlib
here = pathlib.Path(__file__).resolve().parent.parent
# scene, silence before its first line, silence after its last, its lines
SCENES = [
  ('open',  0.6, 0.4, [('a', '«عندك زيت؟»… سؤال زي ده بتسمعه كل يوم. وعشان ترد، يا تقعد تفتكر، يا تبعت حد يبص على الرف، يا تقول للزبون: «ثواني، هشوفلك في المخزن».'),
                       ('b', 'والصنف اللي خلص، محدش بياخد باله منه… غير لما الزبون ييجي ومايلاقيهوش.')]),
  ('title', 0.5, 0.6, [('c', 'ده حل Everwake للسوبر ماركت… زباينك تطلب من موبايلها، وإنت شايف مخزنك كله قدامك.')]),
  ('qr',    0.4, 0.7, [('d', 'QR واحد بس… مطبوع على شنطة المشتريات، وعلى كارت بتحطه جواها… الزبون يعلقه على التلاجة، ويعمل scan وقت ما يحب يطلب.')]),
  ('shop',  0.4, 0.4, [('e', 'منى عملت scan من بيتها… وكل أصناف الماركت ظهرت قدامها، بالأقسام والأسعار.'),
                       ('f', 'لبن، وعيش، وبيض، وكيلو طماطم… كله في طلب واحد، من غير مكالمة، ومن غير ما حد يكتب وراها.'),
                       ('g', 'ولو فيه صنف خلصان، بيبان إنه خلص… فمحدش يطلب حاجة مش موجودة.')]),
  ('get',   0.3, 0.5, [('h', 'عايزاه لحد البيت؟ تكتب العنوان، وتعرف سعر التوصيل قبل ما تأكد.'),
                       ('i', 'ولو معدية عليك، تختار pickup… تلاقي الشنطة جاهزة، وتاخدها من غير طابور.')]),
  ('prep',  0.3, 0.6, [('j', 'الطلب بيظهر عندك في نفس اللحظة… بكل صنف، وكميته، واسم الزبون.'),
                       ('k', 'جهزته؟ سواق الدليفري ياخده على موبايله، والزبونة تتابعه خطوة بخطوة لحد الباب.')]),
  ('stock', 0.5, 0.6, [('l', 'ودلوقتي أهم حاجة عندك… المخزن.'),
                       ('m', 'كل صنف قدامك على الشاشة: فاضل منه كام، واتباع منه كام، وإيه اللي محتاج تجيبه.'),
                       ('n', 'اتباع لبن؟ الرقم بينزل لوحده. جالك توريد؟ سجله، والرقم يطلع تاني.'),
                       ('o', 'ولما صنف يقرب يخلص، يوصلك تنبيه… قبل ما الرف يفضى، مش بعدها.')]),
  ('two',   0.3, 0.7, [('p', 'طيب، والبيع اللي من الكاشير؟ فيه طريقتين، والاتنين ينفعوا.'),
                       ('q', 'عندك برنامج كاشير؟ نوصله بالحل… وكل بيعة عليه تنزل من المخزن على طول.'),
                       ('r', 'معندكش؟ تسجل بيعك ومخزنك على Everwake نفسه… والكمية تنزل برضه.'),
                       ('s', 'وفي الحالتين، الكمية اللي فاضلة من كل صنف بتبقى مظبوطة… على الرف، وعند الكاشير، وفي طلبات الـ delivery.')]),
  ('dash',  0.3, 0.5, [('t', 'ومن نفس الشاشة تتابع الطلبات، والأصناف، ومناطق التوصيل، وسواقين الدليفري، والعملاء.'),
                       ('u', 'وتعرف إيه أكتر حاجة بتتباع، وإمتى الزحمة، ومين بيشتري منك كل أسبوع.'),
                       ('v', 'وصنف راكد على الرف؟ تعمل عليه عرض، ويظهر لكل زباينك في ثانية.')]),
  ('end',   0.5, 2.8, [('w', 'Everwake للسوبر ماركت… كل اللي على الرف، قدام عينك.')]),
]
GAP = 0.4
REAL = json.loads((here / 'script/voice.json').read_text()) if (here / 'script/voice.json').exists() else {}
WARP = json.loads((here / 'script/words.json').read_text()) if (here / 'script/words.json').exists() else {}
def est(t):
    words = len(re.findall(r'[^\s…،؟.:«»]+', t.replace('الـ ', 'الـ')))
    return round(words / 2.7 + 0.28 * t.count('…') + 0.12 * len(re.findall('[،؟:]', t)) + 0.25, 2)
t, out = 0.0, []
for sid, lead, tail, lines in SCENES:
    at, L = lead, []
    for i, (lid, text) in enumerate(lines):
        d = REAL.get(lid) or est(text); L.append(dict(id=lid, at=round(at, 2), dur=d, text=text, **({'warp': WARP[lid]} if lid in WARP else {}))); at += d + (GAP if i < len(lines) - 1 else 0)
    dur = round(at + tail, 1); out.append(dict(id=sid, start=round(t, 2), duration=dur, lines=L)); t += dur
if __name__ == '__main__':
    (here / 'script/timing.json').write_text(json.dumps(dict(total=round(t, 2), scenes=out), ensure_ascii=False, indent=1))
    (here / 'voiceover-lines.txt').write_text('\n\n'.join(x['text'] for s in out for x in s['lines']) + '\n')
    for s in out: print(f"{s['start']:6.2f} {s['duration']:5.1f} {s['id']:7}", ' | '.join(f"{x['id']}@{x['at']}+{x['dur']}" for x in s['lines']))
    print('total', round(t, 2))
