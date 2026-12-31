import type { QrMenuData } from '@/components/qr/QrMenu';
import { windowsOn } from './hours';
import type { NetworkRestaurant } from './network';
import type { Hours } from './types';

const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const clean = (o: unknown): unknown => Array.isArray(o) ? o.map(clean)
  : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)).map(([k, v]) => [k, clean(v)])) : o;

// What search engines and AI assistants read on the restaurant's page: each
// branch as a Restaurant, and the menu with today's prices and what is sold out. A supermarket (021) is its
// branches only: its thousands of products would double the page.
export function menuJsonLd(r: NetworkRestaurant, m: QrMenuData, site: string): string {
  const url = `${site}/eat/${r.slug}`;
  const hours = r.hours as Record<string, Hours> | null;
  const shop = r.kind === 'supermarket';
  const graph = [
    ...r.branches.map(b => ({
      '@type': shop ? 'GroceryStore' : 'Restaurant', '@id': `${url}#${b.code}`, name: r.branches.length > 1 ? `${r.name_ar} · ${b.name_ar}` : r.name_ar, alternateName: r.name_en, url: `${url}?branch=${b.code}`,
      image: r.cover_url, logo: r.logo_url, description: r.about_ar || r.about_en, servesCuisine: shop ? null : r.cuisines, telephone: b.phone, hasMap: b.maps_url, currenciesAccepted: r.currency,
      address: b.address_ar ? { '@type': 'PostalAddress', streetAddress: b.address_ar, addressLocality: b.area_ar } : null,
      geo: b.lat != null && b.lng != null ? { '@type': 'GeoCoordinates', latitude: b.lat, longitude: b.lng } : null,
      openingHoursSpecification: DAY.flatMap((d, i) => windowsOn(hours?.[b.code], i).map(w => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: d, opens: w.open, closes: w.close }))),
      areaServed: r.zones.filter(z => z.branch_code === b.code).flatMap(z => z.areas.length ? z.areas : [z.name_ar]),
      aggregateRating: r.rating ? { '@type': 'AggregateRating', ratingValue: r.rating.stars, reviewCount: r.rating.count } : null,
      hasMenu: shop ? null : { '@id': `${url}#menu` },
      potentialAction: { '@type': 'OrderAction', target: { '@type': 'EntryPoint', urlTemplate: `${url}?branch=${b.code}` },
        deliveryMethod: [b.delivery && 'http://purl.org/goodrelations/v1#DeliveryModeOwnFleet', b.pickup && 'http://purl.org/goodrelations/v1#DeliveryModePickUp'].filter(Boolean) }
    })),
    ...(shop ? [] : [{ '@type': 'Menu', '@id': `${url}#menu`, url, inLanguage: ['ar', 'en'],
      hasMenuSection: m.categories.map(c => ({ '@type': 'MenuSection', name: c.name_ar || c.name_en,
        hasMenuItem: c.items.map(i => ({ '@type': 'MenuItem', name: i.name, alternateName: i.name_en, description: i.desc, image: i.photo,
          offers: i.price == null ? null : { '@type': 'Offer', price: i.price, priceCurrency: r.currency,
                                             availability: i.available ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut' } })) })) }])
  ];
  // "<" would let a dish's name close the script tag
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': clean(graph) }).replace(/</g, '\\u003c');
}
