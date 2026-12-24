# Every WhatsApp message

The 19 texts the clinic sends first, with example names and times filled in. Read them before they
go to Meta: changing a text after it is approved means sending it for approval again.

This page is written from `src/lib/adapters/whatsapp.ts`; change them there.

## Booking received

Right after a patient books. `booking_received`

<div dir="rtl">

> أهلًا محمد، حجزك في مركز النور الطبي وصل: د. أحمد سامي، السبت ٢٦ ديسمبر الساعة ٦:٣٠ م. هنأكد معاك قريب. لو حبيت تغيّر الميعاد أو تلغيه، كله من صفحة الحجز.
>
> [ صفحة الحجز ]

</div>

## Booking confirmed

When the front desk confirms it. `booking_confirmed`

<div dir="rtl">

> أهلًا محمد، ميعادك في مركز النور الطبي اتأكد: د. أحمد سامي، السبت ٢٦ ديسمبر الساعة ٦:٣٠ م. مستنيينك. العنوان وكل التفاصيل في صفحة الحجز.
>
> [ صفحة الحجز ]

</div>

## Time changed

When the patient or the front desk moves the booking. `booking_moved`

<div dir="rtl">

> أهلًا محمد، ميعادك اتغيّر. الميعاد الجديد مع د. أحمد سامي: الأحد ٢٧ ديسمبر الساعة ٧:٠٠ م. مستنيينك فيه، والميعاد القديم اتلغى.
>
> [ صفحة الحجز ]

</div>

## Booking cancelled

When it is cancelled, by either side. `booking_cancelled`

<div dir="rtl">

> أهلًا محمد، حجزك مع د. أحمد سامي يوم السبت ٢٦ ديسمبر الساعة ٦:٣٠ م اتلغى. لو حبيت تحجز ميعاد تاني، اختار اللي يناسبك من هنا.
>
> [ احجز ميعاد تاني ]

</div>

## The doctor is away

When the front desk closes a day the patient had booked. It never says why. `doctor_away`

<div dir="rtl">

> أهلًا محمد، بنعتذرلك: ميعادك مع د. أحمد سامي في مركز النور الطبي، السبت ٢٦ ديسمبر الساعة ٦:٣٠ م، مش هنقدر نستقبلك فيه. اختار ميعاد تاني يناسبك من هنا، بياناتك موجودة ومش هتكتب حاجة تاني.
>
> [ اختار ميعاد تاني ]

</div>

## Reminder, the day before

24 hours before, or as set in Settings. `reminder_24h`

<div dir="rtl">

> أهلًا محمد، بنفكرك بميعادك في مركز النور الطبي مع د. أحمد سامي: بكرة السبت الساعة ٦:٣٠ م. أكّد إنك جاي، ولو الميعاد مش مناسب غيّره أو الغيه من الأزرار دي.
>
> [ تأكيد ] &nbsp; [ إلغاء ] &nbsp; [ تغيير الميعاد ]

</div>

## Reminder, the same day

2 hours before, or as set in Settings. `reminder_2h`

<div dir="rtl">

> أهلًا محمد، ميعادك مع د. أحمد سامي قرّب: النهارده الساعة ٦:٣٠ م. مستنيينك في مركز النور الطبي، ولو ظروفك اتغيرت بلّغنا من الأزرار دي.
>
> [ تأكيد ] &nbsp; [ إلغاء ] &nbsp; [ تغيير الميعاد ]

</div>

## A time opened up

To the first three on the waiting list. The first to answer gets it. `waitlist_slot_offer`

<div dir="rtl">

> أهلًا محمد، فضي ميعاد مع د. أحمد سامي: السبت ٢٦ ديسمبر الساعة ٦:٣٠ م. لو يناسبك دوس احجزهولي دلوقتي، لأن أول واحد يرد بياخده.
>
> [ احجزهولي ] &nbsp; [ مش مناسب ]

</div>

## Somebody was faster

To the others who were offered the same time. `waitlist_slot_taken`

<div dir="rtl">

> أهلًا محمد، الميعاد اللي فضي مع د. أحمد سامي يوم السبت ٢٦ ديسمبر الساعة ٦:٣٠ م حد سبقك وحجزه. مكانك لسه محفوظ في قايمة الانتظار، وهنبلغك أول ما يفضى غيره.

</div>

## Your turn is getting closer

On the day, as the line moves. Four at most. `queue_update`

<div dir="rtl">

> أهلًا محمد، بخصوص دورك مع د. أحمد سامي: قدامك اتنين، حوالي ٢٠ دقيقة، يعني على ٦:٤٠ م. هنبلغك لما الدور الجاي يبقى دورك، وتقدر تتابعه أول بأول من هنا.
>
> [ تابع دورك ]

</div>

## You are next

When they are the next to go in. `your_turn_next`

<div dir="rtl">

> أهلًا محمد، الدور الجاي دورك مع د. أحمد سامي: حوالي ١٠ دقايق، يعني على ٦:٤٠ م. خليك قريب، ولو لسه في الطريق إحنا مستنيينك في العيادة.
>
> [ تابع دورك ]

</div>

## Before the lab

When the doctor orders tests. Tests collected at the lab only are never named. `lab_prep`

<div dir="rtl">

> أهلًا محمد، دي تحاليل كشفك عند د. أحمد سامي في مركز النور الطبي. عشان النتيجة تطلع مظبوطة، ده اللي محتاجينه منك قبل ما تيجي المعمل: سكر صايم: صايم من ٨ لـ ١٠ ساعات، والمياه عادي. صورة دم كاملة: من غير تحضير. ولو عندك أي سؤال، اكتبهولنا هنا.

</div>

## Result ready

When the lab doctor approves it. `lab_result_ready`

<div dir="rtl">

> أهلًا محمد، نتيجتك جاهزة. دي تحاليل كشفك عند د. أحمد سامي في مركز النور الطبي. لو حبيت تشوفها على موبايلك افتحها من هنا، وهيوصلك كود على رقمك ده. ولو حبيت تستلمها ورق، هي مستنياك في المعمل.
>
> [ شوف النتيجة ]

</div>

## Result ready, at the lab only

For tests that are never sent on WhatsApp. `lab_result_pickup`

<div dir="rtl">

> أهلًا محمد، نتيجتك جاهزة. دي تحاليل كشفك عند د. أحمد سامي، ومستنياك في المعمل في مركز النور الطبي. عدّي استلمها في الوقت اللي يناسبك.

</div>

## Code to open the result

When the patient asks for it on the result page. `result_link_code`

<div dir="rtl">

> كود التأكيد بتاعك 204618. الكود ده ليك إنت بس، متديهوش لحد.
>
> [ انسخ الكود ]

</div>

## Follow-up

Before the date the doctor set. One tap confirms it. `follow_up_reminder`

<div dir="rtl">

> أهلًا محمد، متابعتك مع د. أحمد سامي في مركز النور الطبي قرّبت. زي ما اتحدد في الكشف، شايلينلك ميعاد: السبت ٢٦ ديسمبر الساعة ٦:٣٠ م. دوس تأكيد ويبقى بتاعك. هنفضل شايلينه لحد بكرة الجمعة الساعة ٣:٠٠ م، ولو الوقت مش مناسب دوس ميعاد تاني.
>
> [ تأكيد الميعاد ] &nbsp; [ ميعاد تاني ]

</div>

## Follow-up, day already full

The same, when that day has no free time. `follow_up_open`

<div dir="rtl">

> أهلًا محمد، متابعتك مع د. أحمد سامي في مركز النور الطبي اتحددت في الكشف على يوم السبت ٢٦ ديسمبر، ومفيش وقت فاضي في اليوم ده دلوقتي. اختار الميعاد اللي يناسبك من هنا، بياناتك موجودة ومش هتكتب حاجة تاني.
>
> [ اختار ميعاد ]

</div>

## The doctor's day

To the doctor, every morning. `doctor_day_schedule`

<div dir="rtl">

> صباح الخير د. أحمد سامي، جدولك النهارده: ٣ كشوفات. ٥:٠٠ م محمد علي، ٥:٢٠ م سعاد حسين، ٦:٠٠ م ليلى محمد. القايمة بتتحدث أول بأول على الديسك لو حد حجز أو لغى.
>
> [ افتح الديسك ]

</div>

## Continue the conversation

When the clinic wants to answer after WhatsApp's 24 hours have passed. `reply_waiting`

<div dir="rtl">

> بخصوص رسالتك لـ مركز النور الطبي: الرد جاهز عندنا. دوس الزرار اللي تحت ونكمّل معاك الكلام هنا.
>
> [ كمّل المحادثة ]

</div>
