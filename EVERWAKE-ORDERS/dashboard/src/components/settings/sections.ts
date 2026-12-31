import { BookOpenText, Bot, Boxes, Calculator, ClipboardList, CreditCard, FileBarChart, HeartHandshake, MessagesSquare, Palette, PlugZap, QrCode, ShoppingBag, Smartphone, UsersRound } from 'lucide-react';

// Every settings area: its name, its group in the settings list, and in one plain line what it changes.
export const SETTINGS_SECTIONS = [
  { key: 'agent', group: 'The agent', label: 'The agent', icon: Bot, only: 'restaurant',
    about: 'Its name, how it talks, and the facts about your restaurant it may tell customers.' },
  { key: 'knowledge', group: 'The agent', label: 'Answers to questions', icon: BookOpenText, only: 'restaurant',
    about: 'Your answers to questions that are not about the menu: parking, parties, allergies, Wi-Fi…' },
  { key: 'stock', group: 'Orders and payment', label: 'Stock and till', icon: Boxes, only: 'shop',
    about: 'When a product counts as running low, who is told, and where the shop’s sales are recorded.' },
  { key: 'ordering', group: 'Orders and payment', label: 'Ordering rules', icon: ClipboardList,
    about: 'Payment methods, what the agent asks before placing an order, ordering outside opening hours, test numbers and new-order tickets.' },
  { key: 'payments', group: 'Orders and payment', label: 'Online payments', icon: CreditCard,
    about: 'Connect Paymob so customers can pay by card or mobile wallet through a link.' },
  { key: 'qr', group: 'Orders and payment', label: 'QR ordering in the branch', icon: QrCode, only: 'restaurant',
    about: 'A QR code for the counter and each table: customers see the menu, order and pay from their phone, and the kitchen gets it.' },
  { key: 'online', group: 'Orders and payment', label: 'Online ordering', icon: ShoppingBag,
    about: 'Your own page for delivery and pickup orders, a place in the Everwake directory, and orders from ChatGPT and other assistants.' },
  { key: 'guests', group: 'Orders and payment', label: 'Guests coming back', icon: HeartHandshake,
    about: 'How QR guests hear their order is ready, a welcome gift, ratings and Google reviews, bring-a-friend and WhatsApp follow-ups.' },
  { key: 'pos', group: 'Connections', label: 'Cashier system (POS)', icon: Calculator,
    about: 'Every order goes straight into Foodics, Odoo or Loyverse, so nobody types it twice.' },
  { key: 'integrations', group: 'Connections', label: 'Other systems', icon: PlugZap,
    about: 'For your developer: send orders to any other POS, ERP or CRM, and let it update stock and order status here.' },
  { key: 'messages', group: 'Orders and payment', label: 'Automatic messages', icon: MessagesSquare,
    about: 'The WhatsApp messages sent when an order moves on the board, and while the agent is switched off.' },
  { key: 'whatsapp', group: 'Connections', label: 'WhatsApp number', icon: Smartphone,
    about: 'The number customers message, and whether it is connected.' },
  { key: 'brand', group: 'Your restaurant', label: 'Logo and colour', icon: Palette,
    about: 'Your logo and colour on the dashboard and on the menu pictures.' },
  { key: 'report', group: 'Your restaurant', label: 'Daily report', icon: FileBarChart,
    about: 'A summary of the day, sent to the owner’s WhatsApp.' },
  { key: 'team', group: 'Your restaurant', label: 'Team', icon: UsersRound,
    about: 'Who can use the dashboard, and what each person can do.' }
] as const;

// the areas this business has: a supermarket has no agent and no tables, a restaurant no shelves
export const sectionsFor = (shop: boolean) => SETTINGS_SECTIONS.filter(s => (!('only' in s) || (s.only === 'shop') === shop));
