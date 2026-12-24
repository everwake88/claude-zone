export const EW = {
  ar: {
    title: 'اطلب من المطعم على طول', sub: 'المنيو والأسعار من المطعم نفسه، وطلبك بيروح لمطبخه من غير وسيط.', metaTitle: 'اطلب أكل أونلاين من المطعم على طول | Everwake',
    metaSub: 'مطاعم بتوصلك أو تستلم منها بنفسك: المنيو والأسعار وسعر التوصيل لمنطقتك، والدفع كارت أو كاش.',
    area: 'منطقتك', areaHint: 'مثلاً: المعادي', want: 'نفسك في إيه؟', wantHint: 'برجر، كشري، اسم مطعم', find: 'دوّر', near: 'استخدم مكاني', nearOn: 'مكانك الحالي', finding: 'بنحدد مكانك…', blocked: 'الموقع مقفول من إعدادات المتصفح. اكتب منطقتك.',
    any: 'توصيل أو استلام', delivery: 'توصيل', pickup: 'استلام', openNow: 'المفتوح بس', clear: 'امسح البحث',
    listAll: 'كل المطاعم', listArea: (a: string) => `مطاعم لـ ${a}`, listHere: 'مطاعم قريبة منك', count: (n: number) => n === 1 ? 'مطعم واحد' : n === 2 ? 'مطعمين' : n <= 10 ? `${n} مطاعم` : `${n} مطعم`,
    open: 'مفتوح', closed: 'مقفول دلوقتي', busy: 'عليه ضغط', free: 'توصيل مجاني', fee: (f: string) => `توصيل ${f}`, feeLater: 'التوصيل بيأكده الفرع', mins: (a: number, b: number) => `${a}–${b} دقيقة`,
    pickupOnly: 'استلام بس لمنطقتك', km: (k: number) => `على بعد ${k} كم`, from: (p: string) => `الأسعار من ${p}`,
    none: 'مفيش مطاعم هنا لسه', noneSub: 'أول ما مطعم يفتح الطلب الأونلاين هيظهر هنا.', noMatch: 'ملقيناش مطعم بالمواصفات دي', noMatchSub: 'جرّب منطقة تانية أو كلمة أبسط.', more: 'مطاعم أكتر',
    owner: 'عندك مطعم؟', ownerSub: 'افتح صفحة طلب باسمك، بمنيو بيتحدث لوحده وطلبات بتوصل لمطبخك.', ownerLink: 'اعرف أكتر عن Everwake', privacy: 'الخصوصية', terms: 'الشروط', lang: 'English'
  },
  en: {
    title: 'Order straight from the restaurant', sub: 'The menu and prices are the restaurant’s own, and your order goes to its kitchen with nobody in between.', metaTitle: 'Order food online straight from the restaurant | Everwake',
    metaSub: 'Restaurants that deliver to you or have it ready to collect: live menus, prices and the delivery fee for your area. Pay by card or cash.',
    area: 'Your area', areaHint: 'For example: Maadi', want: 'What do you feel like?', wantHint: 'Burger, koshary, a restaurant', find: 'Search', near: 'Use my location', nearOn: 'Your current location', finding: 'Finding you…', blocked: 'Location is blocked in your browser settings. Type your area instead.',
    any: 'Delivery or pickup', delivery: 'Delivery', pickup: 'Pickup', openNow: 'Open now', clear: 'Clear search',
    listAll: 'All restaurants', listArea: (a: string) => `Restaurants for ${a}`, listHere: 'Restaurants near you', count: (n: number) => n === 1 ? '1 restaurant' : `${n} restaurants`,
    open: 'Open', closed: 'Closed right now', busy: 'Very busy', free: 'Free delivery', fee: (f: string) => `Delivery ${f}`, feeLater: 'Branch confirms the delivery fee', mins: (a: number, b: number) => `${a}–${b} min`,
    pickupOnly: 'Pickup only for your area', km: (k: number) => `${k} km away`, from: (p: string) => `Prices from ${p}`,
    none: 'No restaurants here yet', noneSub: 'As soon as a restaurant opens online ordering, it shows up here.', noMatch: 'No restaurant matches that', noMatchSub: 'Try another area or a simpler word.', more: 'More restaurants',
    owner: 'Do you own a restaurant?', ownerSub: 'Open an ordering page in your name, with a menu that updates itself and orders that reach your kitchen.', ownerLink: 'More about Everwake', privacy: 'Privacy', terms: 'Terms', lang: 'عربي'
  }
};
export type EatWords = typeof EW.ar;
