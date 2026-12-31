// A supermarket reads the shared pages in its own words: the same key as everywhere (the English text),
// with what a supermarket sees instead, in English and in Arabic. Pages only a supermarket has use plain
// t('…') and i18n-ar.ts. scripts/check-i18n.mjs says when a shared page has a restaurant's word in it
// that is neither here nor in scripts/i18n-shop-hidden.txt.
export const SHOP: Record<string, [en: string, ar: string]> = {
  // ---- the frame
  "Your restaurant": ["Your shop", "محلك"],
  "Stock": ["Stock", "المخزن"],
  "Menu": ["Menu", "القايمة"],
  "What the agent knows and how your restaurant works. Every save reaches the agent on its next message.": ["How your shop works: its orders, its stock and its people.", "طريقة شغل محلك: الطلبات والمخزن والفريق."],
  "Saved — the agent knows on the next message": ["Saved", "اتحفظ"],
  "agent": ["the system", "النظام"],
  "by the agent": ["by itself", "لوحده"],
  "Kitchen": ["Packing", "التجهيز"],
  "Preparing": ["Being packed", "بيتجهز"],
  "In the kitchen": ["Being packed", "بيتجهز"],
  "in the kitchen": ["being packed", "بيتجهز"],
  "Guests coming back": ["Customers coming back", "رجوع العملاء"],

  // ---- the settings list
  "Payment methods, what the agent asks before placing an order, ordering outside opening hours, test numbers and new-order tickets.": ["Where you deliver, orders outside opening hours, and new orders on WhatsApp.", "بتوصل فين، والطلبات بره مواعيد الشغل، والطلبات الجديدة على الواتساب."],
  "Your own page for delivery and pickup orders, a place in the Everwake directory, and orders from ChatGPT and other assistants.": ["Your page and its QR code: customers order for delivery or to collect, and pay.", "صفحتك والـQR بتاعها: العميل يطلب توصيل أو يستلم من الفرع، ويدفع."],
  "How QR guests hear their order is ready, a welcome gift, ratings and Google reviews, bring-a-friend and WhatsApp follow-ups.": ["How customers hear their order is ready, ratings and Google reviews, bring-a-friend and WhatsApp follow-ups.", "إزاي العميل يعرف إن طلبه جاهز، التقييمات وتقييمات جوجل، هات صاحبك، ورسايل المتابعة على الواتساب."],
  "Every order goes straight into Foodics, Odoo or Loyverse, so nobody types it twice.": ["Your cashier program and Everwake share one stock: what is sold at the till comes off here, and online orders land there.", "برنامج الكاشير وEverwake على مخزون واحد: اللي يتباع على الكاشير بينقص هنا، والطلبات الأونلاين بتنزل هناك."],
  "For your developer: send orders to any other POS, ERP or CRM, and let it update stock and order status here.": ["For your developer: send orders to any other cashier program or ERP, and let it send its sales and stock here.", "للمبرمج بتاعك: ابعت الطلبات لأي برنامج كاشير أو ERP تاني، وخليه يبعت مبيعاته ومخزونه هنا."],
  "The WhatsApp messages sent when an order moves on the board, and while the agent is switched off.": ["The WhatsApp messages sent when an order moves on the board.", "رسايل الواتساب اللي بتتبعت لما الطلب يتحرك على لوحة الطلبات."],
  "Your logo and colour on the dashboard and on the menu pictures.": ["Your logo and colour on the dashboard and on your ordering page.", "اللوجو واللون بتوعك في لوحة التحكم وفي صفحة الطلب."],
  "A summary of the day, sent to the owner’s WhatsApp.": ["The day’s sales and what to reorder, sent to your WhatsApp.", "مبيعات اليوم والأصناف اللي محتاجة تتطلب، على الواتساب بتاعك."],

  // ---- bills
  "Your share": ["Your share", "صافي المحل"],
  "Everwake takes {p} of the food in each WhatsApp and online order, after discounts{delivery}{vat}, and {p} of each QR order’s total.": ["Everwake takes {p} of each online order, after discounts{delivery}{vat}. Sales at the till are not counted.", "Everwake بياخد {p} من كل طلب أونلاين بعد الخصومات{delivery}{vat}. مبيعات الكاشير مش محسوبة."],

  // ---- branches
  "{branch} stopped taking orders — the agent offers another branch": ["{branch} stopped taking orders", "{branch} وقف استقبال الطلبات"],
  "Where orders are made. Opening hours, fees and the switches here decide what the agent promises.": ["Where orders are packed. Opening hours, fees and the switches here decide what your ordering page offers.", "الأماكن اللي بتتجهز فيها الطلبات. المواعيد والرسوم والمفاتيح هنا بتحدد اللي صفحة الطلب بتعرضه."],
  "The agent tells customers this branch is too busy right now and offers another open branch. It starts taking orders again by itself.": ["The ordering page says this branch is too busy right now. It starts taking orders again by itself.", "صفحة الطلب هتقول إن الفرع ده زحمة دلوقتي. وهيرجع يستقبل طلبات لوحده."],
  "Its delivery fee, minimum order and VAT are what the agent quotes (a delivery zone can set its own fee).": ["Its delivery fee, minimum order and VAT are what customers see (a delivery zone can set its own fee).", "سعر التوصيل والحد الأدنى والضريبة بتوعه هما اللي العميل بيشوفهم (ومنطقة التوصيل ممكن يبقى ليها سعرها)."],
  "“Taking orders” and “Too busy” are for right now: while a branch is off, the agent offers another one.": ["“Taking orders” and “Too busy” are for right now: while a branch is off, nobody can order from it.", "«بيستقبل طلبات» و«زحمة جداً» للوقت الحالي: طول ما الفرع واقف، محدش يقدر يطلب منه."],
  "Open a branch (the pencil) for what is different there: seating, payment methods and table bookings. Its own dishes and prices are in Menu.": ["Open a branch (the pencil) to change its details. Each branch has its own stock.", "افتح الفرع (القلم) عشان تغير بياناته. وكل فرع ليه مخزونه."],
  "{a} waiting · {b} in the kitchen · {c} ready": ["{a} waiting · {b} being packed · {c} ready", "{a} مستني · {b} بيتجهز · {c} جاهز"],
  "Add opening hours so the agent knows when to take orders": ["Add opening hours so customers know when they can order", "ضيف مواعيد الشغل عشان العميل يعرف يطلب إمتى"],
  "Cooks in": ["Packed in", "بيتجهز في"],
  "Switched off — the agent offers another branch": ["Switched off — no orders from this branch", "مقفول — مفيش طلبات من الفرع ده"],
  "Branch saved — the agent knows on the next message": ["Branch saved", "اتحفظ الفرع"],
  "The kitchen's number; empty = the restaurant's (Settings → Ordering rules).": ["New orders and low-stock alerts go to it; empty = the shop's (Settings → Ordering rules).", "بيوصله الطلبات الجديدة وتنبيهات المخزن؛ فاضي = رقم المحل (الإعدادات ← قواعد الطلب)."],

  // ---- customers
  "Open the chat": ["Message on WhatsApp", "كلّمه على الواتساب"],
  "Everyone who wrote to you on WhatsApp. The agent remembers each one's last order and addresses — by their number, or by the private id WhatsApp sometimes shows instead.": ["Everyone who ordered online, with what they spent and where they live.", "كل اللي طلبوا أونلاين، وصرفوا كام، وساكنين فين."],
  "Everyone who wrote to you, with their orders and the addresses they used.": ["Everyone who ordered from your page, with their orders and the addresses they used.", "كل اللي طلبوا من صفحتك، بطلباتهم والعناوين اللي استخدموها."],
  "Open a customer to add a note for your team or a tag, or to block someone (the agent stops answering them).": ["Open a customer to add a note for your team or a tag.", "افتح العميل عشان تضيف ملاحظة لفريقك أو تصنيف."],
  "No more offers to this guest": ["No more offers to this customer", "مفيش عروض تاني للعميل ده"],

  // ---- drivers
  "Add the driver. A sign-in link goes to their WhatsApp from your restaurant’s number. They open it once on their phone and stay signed in.": ["Add the driver. A sign-in link goes to their WhatsApp from your shop’s number. They open it once on their phone and stay signed in.", "ضيف الطيار. هيوصله رابط دخول على الواتساب من رقم محلك، يفتحه مرة واحدة من موبايله ويفضل داخل."],
  "The customer and the driver can chat through your WhatsApp number, or call each other. The agent knows where the driver is if the customer asks.": ["The customer follows the order on its page, and the two can call each other.", "العميل بيتابع طلبه من صفحته، ويقدروا يكلموا بعض بالتليفون."],

  // ---- offers
  "WhatsApp-only deals. The cart applies them by itself; the agent mentions one when it genuinely helps the customer.": ["Deals customers see on your ordering page. The cart and the till apply them by themselves.", "عروض العميل بيشوفها في صفحة الطلب. السلة والكاشير بيحسبوها لوحدهم."],
  "on {n} dishes": ["on {n} products", "على {n} صنف"],
  "Offer on — the agent mentions it when it fits": ["Offer on", "العرض شغال"],
  "Offer saved — the agent knows on the next message": ["Offer saved", "اتحفظ العرض"],
  "A WhatsApp-only offer (a free side, free delivery, 10% off) is the easiest way to move customers from the delivery apps to your own line.": ["Put 10% off a product that is not moving, or free delivery over a big basket: customers see it on your ordering page.", "اعمل خصم 10% على صنف مش ماشي، أو توصيل مجاني على الطلب الكبير، والعميل هيشوفه في صفحة الطلب."],
  "How the agent should describe it": ["What customers read under it", "العميل يقرا إيه تحته"],
  "Specific dishes": ["Specific products", "أصناف معينة"],
  "Dishes": ["Products", "الأصناف"],
  "Only customers who send this code get it; the agent never reveals it.": ["Only customers who type this code at checkout get it.", "بياخده بس العميل اللي يكتب الكود ده وهو بيأكد الطلب."],
  "Limit it if you like: some dishes or categories, some branches, days and hours, a minimum order, first orders only, or a promo code.": ["Limit it if you like: some products or categories, some branches, days and hours, a minimum order, first orders only, or a promo code.", "وتقدر تحدده: أصناف أو أقسام معينة، فروع معينة، أيام وساعات، حد أدنى للطلب، أول طلب بس، أو كود خصم."],
  "10 = the customer’s 10th, 20th, 30th… order gets it, on WhatsApp and the QR menu. The agent tells them how close they are.": ["10 = the customer’s 10th, 20th, 30th… online order gets it.", "10 = الطلب الأونلاين العاشر والعشرين والتلاتين… للعميل ياخده."],
  "Shown on the English QR menu. Empty = the Arabic title.": ["Shown when the ordering page is in English. Empty = the Arabic title.", "بيظهر لما صفحة الطلب تبقى بالإنجليزي. فاضي = الاسم العربي."],
  "Reward only — given to a guest with their own code": ["Reward only — given to a customer with their own code", "هدية بكود بس — بتتدي للعميل بكود خاص بيه"],
  "Not on the menu or mentioned by the agent. Use it for the welcome gift, a friend’s gift or a birthday gift in Settings → Guests coming back.": ["Not shown on your ordering page. Use it for a friend’s gift or a birthday gift in Settings → Customers coming back.", "مش بتظهر في صفحة الطلب. استخدمها لهدية الصاحب أو هدية عيد الميلاد من الإعدادات ← رجوع العملاء."],

  // ---- orders
  "hidden by WhatsApp — reply from the chat": ["hidden by WhatsApp", "واتساب مخبيه"],

  // ---- settings: ordering, messages, brand, payments, report, team
  "Take orders while a branch is closed (prepared when it opens)": ["Take orders while a branch is closed (packed when it opens)", "استقبل طلبات والفرع مقفول (وتتجهز أول ما يفتح)"],
  "Restaurant's operations number": ["Your shop's number for new orders", "رقم المحل للطلبات الجديدة"],
  "Shown next to your name on the dashboard and on top of your menu pictures. A square PNG with a clear background looks best.": ["Shown next to your name on the dashboard and on your ordering page. A square PNG with a clear background looks best.", "بيظهر جنب اسمك في لوحة التحكم وفي صفحة الطلب. أحسن حاجة صورة PNG مربعة من غير خلفية."],
  "Your dashboard takes its colours from your logo and this colour. It is also the colour of the QR menu and the menu pictures.": ["Your dashboard takes its colours from your logo and this colour. It is also the colour of your ordering page.", "لوحة التحكم بتاخد ألوانها من اللوجو بتاعك ومن اللون ده. وده كمان لون صفحة الطلب."],
  "Only owners and managers can see the payment settings.": ["Only owners and managers can see the payment settings.", "إعدادات الدفع بيشوفها صاحب المحل والمديرين بس."],
  "The agent offers “online by card or wallet” and sends a payment link after placing the order.": ["Your ordering page offers “card or wallet, online”, and the order goes through once it is paid.", "صفحة الطلب بتعرض «كارت أو محفظة، أونلاين»، والطلب بيتأكد أول ما يتدفع."],
  "Your WhatsApp, a partner’s, a manager’s. It comes from the restaurant’s number.": ["Your WhatsApp, a partner’s, a manager’s. It comes from the shop’s number.", "الواتساب بتاعك، أو شريك، أو مدير. بيوصل من رقم المحل."],
  "Menu, offers, branches, zones, settings, reports": ["Products, stock, offers, branches, zones, settings, reports", "الأصناف والمخزن والعروض والفروع والمناطق والإعدادات والتقارير"],
  "Orders, the inbox, stock and busy switches, the agent switch": ["Orders, the till, counting stock and entering deliveries", "الطلبات والكاشير وجرد المخزن وتسجيل التوريدات"],

  // ---- settings: customers coming back
  "Keep at least one way to tell guests their order is ready.": ["Keep at least one way to tell customers their order is ready.", "سيب طريقة واحدة على الأقل يعرف بيها العميل إن طلبه جاهز."],
  "How guests hear their order is ready": ["How customers hear their order is ready", "إزاي العميل يعرف إن طلبه جاهز"],
  "The guest turns it on from the order page after ordering by QR. Give them at least one way.": ["The customer turns it on from the order’s page. Give them at least one way.", "العميل بيشغلها من صفحة الطلب بعد ما يطلب. اديله طريقة واحدة على الأقل."],
  "The guest sends a short code to your WhatsApp once, and “ready” arrives there with WhatsApp’s own sound.": ["The customer sends a short code to your WhatsApp once, and “ready” arrives there with WhatsApp’s own sound.", "العميل بيبعت كود قصير على الواتساب بتاعك مرة واحدة، و«جاهز» بتوصله هناك بصوت الواتساب."],
  "Calling a guest needs the official WhatsApp Cloud API; the number you connect today cannot place calls. It switches on here once your number moves to it.": ["Calling a customer needs the official WhatsApp Cloud API; the number you connect today cannot place calls. It switches on here once your number moves to it.", "الاتصال بالعميل محتاج واتساب كلاود الرسمي؛ الرقم المربوط دلوقتي مينفعش يعمل مكالمات. هتتفتح هنا أول ما رقمك ينقل عليه."],
  "Only reward-only offers are listed: they are never on the menu or mentioned by the agent.": ["Only reward-only offers are listed: they are never shown on your ordering page.", "بيظهر هنا الهدايا اللي بكود بس: مش بتظهر في صفحة الطلب."],
  "Rating after the meal": ["Rating after the order", "التقييم بعد الطلب"],
  "They always reach your inbox, with the order and the guest’s words.": ["You find them in Reports, with the order and the customer’s words.", "هتلاقيها في التقارير، بالطلب وكلام العميل."],
  "What the guest sees": ["What the customer sees", "اللي العميل بيشوفه"],
  "After their order, the guest gets a link to send a friend. The friend gets a gift; when the friend orders, the guest gets one too.": ["After their order, the customer gets a link to send a friend. The friend gets a gift; when the friend orders, the customer gets one too.", "بعد طلبه، العميل بياخد لينك يبعته لصاحبه. صاحبه ياخد هدية، ولما صاحبه يطلب، العميل ياخد هدية هو كمان."],
  "The guest gets, when the friend orders": ["The customer gets, when the friend orders", "العميل ياخد، لما صاحبه يطلب"],
  "Pick both gifts (or a welcome gift) — until then the card is not shown to guests.": ["Pick both gifts — until then the card is not shown to customers.", "اختار الهديتين — لحد كده الكارت مش هيظهر للعملاء."],
  "The guest’s gift is valid for": ["The customer’s gift is valid for", "هدية العميل صالحة لمدة"],
  "The WhatsApp message with the guest’s gift": ["The WhatsApp message with the customer’s gift", "رسالة الواتساب بهدية العميل"],
  "Sent from your WhatsApp number to guests who ticked “Send me offers”. The gift reminder also goes to anyone with an unused gift, since they asked for it. Each message ends with how to stop them, and STOP works.": ["Sent from your WhatsApp number to customers who ticked “Send me offers”. The gift reminder also goes to anyone with an unused gift, since they asked for it. Each message ends with how to stop them, and STOP works.", "بتتبعت من رقم الواتساب بتاعك للعملاء اللي علموا على «ابعتولي عروض». تذكير الهدية بيروح كمان لأي حد عنده هدية لسه مستخدمهاش، لأنه هو اللي طلبها. كل رسالة آخرها إزاي يوقفها، وSTOP بتشتغل."],
  "At most, per guest per week": ["At most, per customer per week", "بالكتير، لكل عميل في الأسبوع"],
  "Filled in for each guest:": ["Filled in for each customer:", "بتتملي لكل عميل:"],

  // ---- settings: other systems
  "Every order from WhatsApp, the QR codes and your online page is sent to the address you add, the moment it is placed and each time it moves. If your system is down, it is sent again (1, 2, 4… minutes), up to 7 tries.": ["Every order from your ordering page is sent to the address you add, the moment it is placed and each time it moves. If your system is down, it is sent again (1, 2, 4… minutes), up to 7 tries.", "كل طلب من صفحة الطلب بيتبعت للعنوان اللي تضيفه، أول ما يتعمل وكل ما حالته تتغير. لو نظامك واقع، بيتبعت تاني (بعد 1، 2، 4… دقايق)، لحد 7 محاولات."],
  "Your system calls us with a key: a dish sold out at the POS stops being offered on WhatsApp and the QR menu, and an order marked ready there tells the customer here.": ["Your system calls us with a key: each sale at your till comes off the stock here, a delivery you enter there adds to it, and an order marked ready there tells the customer.", "نظامك بيكلمنا بمفتاح: كل بيعة على الكاشير بتنقص من المخزن هنا، والتوريد اللي تسجله هناك بيزود، والطلب اللي يتعلم جاهز عندك العميل بيتبلغ بيه."],
  "A dish sold out or back": ["How many are left", "فاضل كام"],

  // ---- settings: online ordering
  "Switch on “Your ordering page”, choose how customers get their food and pay, and press Save.": ["Switch on “Your ordering page”, choose how customers get their order and pay, and press Save.", "شغل «صفحة الطلب بتاعتك»، واختار العميل يستلم ويدفع إزاي، ودوس حفظ."],
  "Copy the link and put it where people look for you: your Instagram bio, your Facebook page, and “Order online” on Google Maps.": ["Print the QR code for the door, the till and the bags, and put the link on your Facebook page and Google Maps.", "اطبع كود الـQR للباب والكاشير والشنط، وحط اللينك على صفحتك على فيسبوك وعلى جوجل ماب."],
  "Orders land on the same Orders board and kitchen screen as WhatsApp and QR orders, with your prices, zones and offers.": ["Orders land on the Orders board, with your prices, zones and offers, and come off the stock.", "الطلبات بتنزل على لوحة الطلبات بأسعارك ومناطقك وعروضك، وبتنقص من المخزن."],
  "Your restaurant is not live yet, so nobody can open the page.": ["Your shop is not open to customers yet, so nobody can open the page.", "المحل لسه متفتحش للعملاء، فمحدش يقدر يفتح الصفحة."],
  "Your menu has no dish with a price.": ["You have no product with a price.", "مفيش عندك ولا صنف بسعر."],
  "Go to the menu": ["Go to Products", "روح للأصناف"],
  "Keep delivery or pickup on, so customers can get their food.": ["Keep delivery or pickup on, so customers can get their order.", "سيب التوصيل أو الاستلام شغال، علشان العميل يعرف ياخد طلبه."],
  "A page of your own with your menu, for delivery and pickup. No app and no account needed.": ["A page of your own with your products, for delivery and pickup. No app and no account needed.", "صفحة باسمك فيها أصنافك، للتوصيل والاستلام. من غير تطبيق ولا حساب."],
  "Add a photo": ["Add a photo", "ضيف صورة"],
  "Also at the top of your ordering page.": ["At the top of your ordering page.", "فوق في صفحة الطلب بتاعتك."],
  "Paid on Paymob first; then the kitchen gets the order.": ["Paid on Paymob first; then the order reaches you.", "بيتدفع على Paymob الأول، وبعدها الطلب يوصلك."],
  "One tap sends you a ready message from their number, then the kitchen gets the order. Stops fake orders.": ["One tap sends you a ready message from their number, then the order reaches you. Stops fake orders.", "بدوسة واحدة بيبعتلك رسالة جاهزة من رقمه، وبعدها الطلب يوصلك. بتمنع الطلبات الوهمية."],
  "Straight to the kitchen": ["Straight to you", "يوصلك على طول"],

  // ---- settings: cashier program
  "All {n} dishes have their product.": ["All {n} products are matched.", "كل الأصناف ({n}) مربوطة."],
  "Add its other products to my menu": ["Add its other products here", "ضيف باقي أصنافه هنا"],
  "Bring them in as my menu": ["Bring them all in", "هاتها كلها"],
  "Check which branch is which, and that each dish has its product. Same names are matched for you.": ["Check which branch is which, and that each product is matched. Same barcodes and names are matched for you.", "اختار كل فرع هنا يقابل أنهي فرع هناك، واتأكد إن كل صنف مربوط. الباركود والأسماء المتطابقة بتتربط لوحدها."],
  "Choose the product for {dish}": ["Choose the match for {dish}", "اختار اللي يقابل {dish}"],
  "Connected. {n} dishes matched by name": ["Connected. {n} products matched", "اتربط. {n} صنف اتوصلوا"],
  "Dishes and their products": ["Products here and there", "الأصناف هنا وهناك"],
  "Foodics is connected. Check the branches and dishes below, then switch it on.": ["Foodics is connected. Check the branches and products below, then switch it on.", "فودكس اتربط. راجع الفروع والأصناف تحت، وبعدها شغله."],
  "Match the {n} dishes below, then switch it on. An order with a dish that has no product cannot go through.": ["Match the {n} products below, then switch it on. An order with a product that is not matched cannot go through.", "اربط الأصناف الناقصة تحت ({n}) وبعدها شغله. الطلب اللي فيه صنف مش مربوط مش هيعدي."],
  "Show all {n} dishes": ["Show all {n} products", "وريني كل الأصناف ({n})"],
  "When the kitchen or the driver moves it in Foodics, it moves here and the customer is told.": ["When someone moves it in Foodics, it moves here and the customer is told.", "لما حد يحركه في فودكس، بيتحرك هنا والعميل بيتبلغ."],
  "Within five minutes, on WhatsApp, the QR menu and your online page. It comes back the same way.": ["Within five minutes, on your ordering page. It comes back the same way.", "في خلال خمس دقايق، على صفحة الطلب. وبيرجع بنفس الطريقة."],
  "Your menu here is empty. Bring in the {n} products from {who}, check them, and publish.": ["You have no products here yet. Bring in the {n} products from {who}, with their barcodes and prices.", "مفيش أصناف هنا لسه. هات أصناف {who} ({n})، بالباركود والأسعار بتاعتها."],
  "{a} of {b} dishes have their product. These don’t yet:": ["{a} of {b} products are matched. These are not yet:", "{a} من {b} صنف مربوطين. الناقص:"],

  // ---- settings: WhatsApp number
  "The number customers message, and whether it is connected.": ["The number order updates come from, and whether it is connected.", "الرقم اللي رسايل الطلبات بتطلع منه، ومتوصل ولا لأ."],
  "Webhook set — messages now reach the agent": ["Webhook set", "اتظبط الـ Webhook"],
  "No — the whole restaurant": ["No — the whole shop", "لأ — المحل كله"],
  "The restaurant's WhatsApp number runs on an Evolution API instance. Connect it once; the same engine answers for every restaurant, so nothing else needs setting up. For a paid, ban-proof line, move to the official WhatsApp Cloud API later — the dashboard and the agent stay the same.": ["Your shop's WhatsApp number runs on an Evolution API instance. Connect it once: order updates go out from it, and whoever writes to it gets the link to your ordering page. For a paid, ban-proof line, move to the official WhatsApp Cloud API later.", "رقم واتساب المحل بيشتغل على instance في Evolution API. اربطه مرة واحدة: رسايل الطلبات بتطلع منه، واللي يكلمه بيوصله لينك صفحة الطلب. ولخط رسمي مدفوع من غير خطر حظر، انقل بعدين لـ WhatsApp Cloud API الرسمي."],
  "Scan with the restaurant's phone": ["Scan with the shop's phone", "امسح الكود بتليفون المحل"],
  "Number removed — chats and orders are kept": ["Number removed — orders are kept", "اتشال الرقم — الطلبات محفوظة"],
  "Customers who write to this number will no longer reach the agent, and nothing more is sent from it.": ["Customers who write to this number will no longer get your ordering page, and nothing more is sent from it.", "العملاء اللي هيكلموا الرقم ده مش هيوصلهم لينك صفحة الطلب، ومفيش حاجة هتتبعت منه تاني."],
  "Kept: every chat, order and message. Replies still waiting to be sent go out from your other number, if you have one.": ["Kept: every order. Messages still waiting to be sent go out from your other number, if you have one.", "هيفضل محفوظ: كل الطلبات. والرسايل اللي لسه مستنية تتبعت هتطلع من رقمك التاني، لو عندك."],
  "This is your only number and you are live: after this, the agent answers no one on WhatsApp until you connect a number again.": ["This is your only number and you are live: after this, no order update reaches anyone on WhatsApp until you connect a number again.", "ده رقمك الوحيد وانت شغال: بعد كده مفيش رسايل طلبات هتوصل لحد على الواتساب لحد ما توصل رقم تاني."],

  // ---- delivery zones
  "Zone saved — the agent uses it from the next message": ["Zone saved", "اتحفظت المنطقة"],
  "Outside every zone — the agent offers pickup here.": ["Outside every zone — only pickup is offered here.", "بره كل المناطق — الاستلام من الفرع بس هنا."],
  "← the agent uses this": ["← this one is used", "← دي اللي بتتطبق"],

  // ---- ratings, gifts and follow-ups
  "Before the menu, a new guest is offered a gift for their name and phone. They get a code of their own — on the screen and on WhatsApp.": ["Before the products, a new customer is offered a gift for their name and phone. They get a code of their own, on the screen and on WhatsApp.", "قبل الأصناف، العميل الجديد بيتعرض عليه هدية مقابل اسمه ورقمه. بياخد كود خاص بيه على الشاشة وعلى الواتساب."],
  "Needed for the birthday gift. Always optional for the guest.": ["Needed for the birthday gift. Always optional for the customer.", "محتاجينه لهدية عيد الميلاد. دايمًا اختياري للعميل."],
  "Optional for the guest.": ["Optional for the customer.", "اختياري للعميل."],
  "They can untick it. Only guests who leave it ticked get the follow-ups below.": ["They can untick it. Only customers who leave it ticked get the messages below.", "يقدر يشيل العلامة. الرسايل اللي تحت بتروح بس للي سايبها متعلمة."],
  "Off: guests go straight to the menu.": ["Off: customers go straight to the products.", "مقفولة: العملاء بيدخلوا على الأصناف على طول."],
  "Nothing in this period yet. Ratings, gifts and follow-ups show here once guests order by QR.": ["Nothing in this period yet. Ratings, gifts and messages show here once customers order online.", "لسه مفيش حاجة في الفترة دي. التقييمات والهدايا والرسايل بتظهر هنا لما العملاء يطلبوا أونلاين."],
  "Ratings after the meal": ["Ratings after the order", "التقييمات بعد الطلب"],
  "of {n} happy guests": ["of {n} happy customers", "من {n} عميل مبسوط"],
  "A guest": ["A customer", "عميل"],
  "{n} guests": ["{n} customers", "{n} عميل"],
  "{a} guests get offers on WhatsApp · {b} said STOP": ["{a} customers get offers on WhatsApp, {b} said STOP", "{a} عميل بيوصلهم عروض على واتساب، {b} قالوا STOP"],
  "No friends came from a guest’s link in this period.": ["No friends came from a customer’s link in this period.", "مفيش أصحاب جم من لينك عميل في الفترة دي."],
  "Each one gave the guest who sent the link a gift too.": ["Each one gave the customer who sent the link a gift too.", "كل واحد فيهم إدى العميل اللي بعت اللينك هدية هو كمان."],
};
