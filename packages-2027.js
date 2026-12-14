'use strict';

/**
 * The sponsorship packages in the 2027 brochures, by series.
 *
 * Source: the five 2027 sponsorship brochures as updated in December 2026
 * (CFO/COO, AI Data & Tech, Fundraising for the Private Debt series,
 * Operating Partners, Operational Luxembourg for the Operational Fund
 * Summit). The Company Overview lists events, not packages, and the Sports
 * Investing series has no brochure yet, so it has no packages here.
 *
 * When an event is picked for a deal or an invoice, its series' packages are
 * offered; choosing one fills the package name, its bullet points (one per
 * line, as the invoice prints them) and its price. Everything stays editable.
 *
 * Prices are per event, in pounds, before VAT, as the brochures give them. A
 * package with a price range has `price: null` and says the range in
 * `price_text`; its price is typed in once agreed.
 *
 * Each package's bullets are its "what is included" list, followed by the
 * items the brochure says every package of that kind includes (online
 * branding, email campaigns, room access, media partners) when its own list
 * leaves them out. Where a brochure's at-a-glance table and a package's own
 * list disagree, the package's own list is followed.
 *
 * Every brochure offers the same three further packages (meetings, keynote,
 * round table) at the same prices; they are listed under "Additional
 * packages", between the event packages and the branding options.
 */

const CATALOG_YEAR = 2027;

// What a brochure says every package of a kind includes, worded once
const ROOMS = 'Access to all networking and presentation rooms';
const BRANDING = 'Online branding: logo, speaker images and direct links to your website';
const EMAILS = 'Included on all email campaigns prior to the event';
const MEDIA = 'Branded exposure via our media partners';
const PD_BRANDING = 'Online branding – logo & images of speakers and direct links to sponsor company website';
const PD_EMAILS = 'Marketing campaigns – included on all email campaigns prior to the event';

const EVENT = 'Event packages';
const ADDITIONAL = 'Additional packages';
const EXTRA = 'Additional branding';
const PODCAST = 'Return on Insight podcast';

// Return on Insight, the podcast: offered in the CFO/COO and Operating Partners brochures
const ROI = [
  { id: 'roi-platinum', group: PODCAST, name: 'Return on Insight Platinum Season Partnership', price: 40000, note: 'The whole season',
    bullets: [
      '“Presented by” your brand on every episode of the season',
      'Whole season, 6 episodes',
      'Suggest up to 10 participants to be interviewed for your series',
      'Branding across all episodes, visual and verbal mentions',
      'Option to host an exclusive co-branded Return on Insight networking event',
      'Pre-roll, mid-roll and post-roll host reads on all episodes',
      'Sponsor integration in all teasers across LinkedIn',
      'Co-branded thought leadership article or whitepaper',
    ] },
  { id: 'roi-gold', group: PODCAST, name: 'Return on Insight Gold', price: 20000, note: 'Full episode sponsorship',
    bullets: [
      'Partial season, 2 episodes',
      'Exclusive episode sponsorship: title card, intro and outro verbal mention',
      'Logo overlay for the full episode',
      'Mid-roll host-read ad, 30 to 60 seconds',
      'Sponsor branding in the teaser clip',
      '2 LinkedIn posts, launch and follow-up',
      'Optional in-studio branding',
    ] },
  { id: 'roi-silver', group: PODCAST, name: 'Return on Insight Silver', price: 10000, note: 'Entry-level brand alignment',
    bullets: [
      '1 episode sponsor',
      'Episode segment sponsor, non-exclusive',
      '1 LinkedIn post integration on launch day',
      'Logo in the YouTube description and pinned comment',
      'Optional pre-roll or post-roll host read, 15 to 30 seconds',
    ] },
];

// The three further packages every brochure offers, with the same wording and prices
const RECEPTION_2 = '2 passes to the LPGP drinks and canapés reception after the conference';
const ADDITIONAL_3 = (prefix) => [
  { id: `${prefix}-meetings`, group: ADDITIONAL, name: 'Meetings Package', price: 30000, note: '7 to 10 one-to-one meetings, with a meeting room',
    bullets: [
      'A minimum of 7 and up to 10 one-to-one meeting introductions through the LPGP pre-event format',
      '2 delegate passes for sponsor firm, full access to the event and networking sessions',
      'Dedicated 1-2-1 meeting room at the event',
      'Delegate list supplied before the conference (name and company)',
      ROOMS, RECEPTION_2,
    ] },
  { id: `${prefix}-keynote`, group: ADDITIONAL, name: 'Keynote Presentation', price: 19950,
    bullets: [
      'Exclusive sponsorship of the keynote opening session (20 minutes)',
      'Delegate list supplied 1 week before the conference',
      '2 conference passes for the firm to attend',
      'Access to all presentations and networking functions',
      'Logo on the conference website and all promotional materials',
      'Speaker branding on the website and all promotional materials',
      'Opportunity to distribute approved thought-leadership material',
      'One-page A4 advert included into the conference brochure',
      'Opportunity to feature in an episode of Return on Insight, the LPGP podcast for private capital',
      RECEPTION_2,
    ] },
  { id: `${prefix}-roundtable`, group: ADDITIONAL, name: 'Interactive Round Table', price: 17950,
    bullets: [
      'Lead a 45-minute round table on a topic you set (we can also suggest options)',
      'Delegate list supplied 1 week before the conference',
      '2 delegate passes for sponsor firm, full access to the event and networking sessions',
      '2 LinkedIn advert posts for the sponsor prior to the conference',
      ROOMS, PD_BRANDING, PD_EMAILS,
      'One-page A4 advert included into the conference brochure',
      RECEPTION_2,
    ] },
];

// The four branding options of the CFO/COO and Private Debt brochures (same wording and prices)
const BRANDING_4 = (prefix) => [
  { id: `${prefix}-badges`, group: EXTRA, name: 'Badges & Lanyards', price: 14950,
    bullets: [
      'Your logo on every badge and lanyard worn throughout the conference',
      'A total of 2 delegate passes with full event access',
      'Delegate list before the conference: name and company',
      ROOMS, EMAILS,
    ] },
  { id: `${prefix}-drinks`, group: EXTRA, name: 'Drinks Sponsor', price: 9950,
    bullets: [
      'One hour of drinks after the conference, open to all attendees, with beers, wines, spirits and canapés included',
      'Branded as drinks sponsor on all event marketing and in the main presentation room',
      'A total of 2 delegate passes',
      'Delegate list before the conference',
      ROOMS, EMAILS,
    ] },
  { id: `${prefix}-lunch`, group: EXTRA, name: 'Lunch Sponsor', price: 9950,
    bullets: [
      'Select the menu of your choice; lunch is open to all attendees',
      '3×3 metre exhibition space with table and chairs in the networking area',
      'Branded as lunch sponsor on all event marketing and in the main presentation room',
      'A total of 2 delegate passes',
      'Delegate list before the conference',
      ROOMS, EMAILS,
    ] },
  { id: `${prefix}-wifi`, group: EXTRA, name: 'WiFi Sponsor', price: 9950,
    bullets: [
      'Your logo and the access code on the main presentation-room slides',
      'Branded as WiFi sponsor on all event marketing material',
      'A total of 2 delegate passes',
      'Delegate list before the conference',
      ROOMS, EMAILS,
    ] },
];

const CFO_COO = [
  { id: 'cfo-platinum', group: EVENT, name: 'Platinum Sponsor', price: 44950, note: 'Only one per event',
    bullets: [
      'Moderator or speaker on a panel, first choice of panel with no other service providers on it',
      'A total of 4 delegate passes with full access to the event and networking sessions',
      'A minimum of 10 one-to-one meeting introductions through the LPGP pre-event format',
      '15-minute standalone showcase presentation',
      'Delegate list supplied 4 weeks before the conference',
      '4 LinkedIn advert posts prior to the conference',
      '4 passes to the LPGP drinks and canapés reception',
      '12-month rolling banner on the LPGP home page, hyperlinked to your website',
      'Dedicated on-site account manager',
      ROOMS, BRANDING, EMAILS,
      'Two-page A4 advert in the conference brochure',
      'Additional delegate passes at a 50% discount for your firm',
      'Host of the drinks reception after the conference, open to all attendees for one hour, including beers, wines and soft drinks',
      'Exclusive use of the golf simulator in the exhibition space, with the option to brand its covers and host a competition such as longest drive, the winner’s prize (up to £3,000) covered by LPGP Connect',
    ] },
  { id: 'cfo-lead', group: EVENT, name: 'Lead Sponsor', price: 25950,
    bullets: [
      'Two moderating slots, one in each presentation room, with the option to swap one for a 15-minute spotlight presentation',
      'A total of 4 delegate passes with full access to the event and networking sessions',
      'Delegate list supplied 3 weeks before the conference',
      '4 LinkedIn advert posts prior to the conference',
      'Dedicated on-site account manager',
      '3×3 metre exhibition space with table and chairs in the networking area',
      'Two-page A4 advert in the conference brochure',
      '4 passes to the LPGP drinks and canapés reception',
      'Additional delegate passes at a 50% discount for your firm',
      BRANDING, EMAILS, ROOMS,
    ] },
  { id: 'cfo-co', group: EVENT, name: 'Co-sponsor', price: 17950,
    bullets: [
      'Moderator or speaker on a panel, subject to availability',
      'A total of 3 delegate passes with full access to the event and networking sessions',
      'Delegate list supplied 2 weeks before the conference',
      '3 LinkedIn advert posts prior to the conference',
      'Dedicated on-site account manager',
      '3×3 metre exhibition space with table and chairs in the networking area',
      'One-page A4 advert in the conference brochure',
      '3 passes to the LPGP drinks and canapés reception',
      'Additional delegate passes at a 50% discount for your firm',
      BRANDING, EMAILS, ROOMS,
    ] },
  { id: 'cfo-spotlight', group: EVENT, name: 'Spotlight Presentation', price: 12950,
    bullets: [
      '15-minute case study presentation',
      'Projector access for video or slides',
      'A total of 2 delegate passes, full event access',
      'Delegate list supplied 1 week before the conference',
      '2 LinkedIn advert posts',
      'One-page A4 advert in the conference brochure',
      '2 passes to the LPGP drinks and canapés reception',
      BRANDING, EMAILS, ROOMS,
    ] },
  { id: 'cfo-partner', group: EVENT, name: 'Event Partner', price: 10950,
    bullets: [
      'Speaker on a panel, subject to availability',
      'A total of 2 delegate passes, full event access',
      'Delegate list supplied 1 week before the conference',
      '2 LinkedIn advert posts',
      'One-page A4 advert in the conference brochure',
      '2 passes to the LPGP drinks and canapés reception',
      BRANDING, EMAILS, ROOMS,
    ] },
  { id: 'cfo-exhibitor', group: EVENT, name: 'Exhibitor', price: 9950,
    bullets: [
      '3×3 metre exhibition space with table and chairs',
      'A total of 2 delegate passes, full event access',
      'Delegate list supplied 1 week before the conference',
      '2 LinkedIn advert posts',
      '2 passes to the LPGP drinks and canapés reception',
      BRANDING, EMAILS, ROOMS,
    ] },
  ...ADDITIONAL_3('cfo'),
  ...BRANDING_4('cfo'),
  ...ROI,
];

// AI, Data & Tech: the CFO/COO packages' wording, its own prices, and a raffle for Platinum
const DATA_TECH = [
  { id: 'dt-platinum', group: EVENT, name: 'Platinum Sponsor', price: 44495,
    bullets: [
      'Moderator or speaker on a panel, subject to availability',
      'A total of 4 delegate passes with full access to the event and networking sessions',
      'A minimum of 10 one-to-one meeting introductions through the LPGP pre-event format',
      '15-minute standalone showcase presentation',
      'Delegate list supplied 4 weeks before the conference',
      '4 LinkedIn advert posts prior to the conference',
      'Branded products or report placed at each delegate seat in the conference room',
      'Dedicated on-site account manager',
      'Two-page A4 advert in the conference brochure',
      '4 passes to the LPGP drinks and canapés reception after the conference',
      '3×3 metre exhibition space with table and chairs in the networking area',
      'Additional delegate passes at a 50% discount for your firm',
      '12-month rolling banner on the LPGP home page, hyperlinked to your website',
      'Host of the drinks reception after the conference, open to all attendees for one hour',
      'Host of the raffle of the day, with the winner’s prize covered by LPGP Connect',
      ROOMS, BRANDING, EMAILS,
    ] },
  { id: 'dt-lead', group: EVENT, name: 'Lead Sponsor', price: 32250,
    bullets: [
      'Moderator or speaker on a panel, subject to availability',
      'A total of 4 delegate passes with full access to the event and networking sessions',
      'A minimum of 5 one-to-one meeting introductions through the LPGP pre-event format',
      '15-minute standalone showcase presentation',
      'Delegate list supplied 3 weeks before the conference',
      '4 LinkedIn advert posts prior to the conference',
      'Branded products or report placed at each delegate seat in the conference room',
      'Dedicated on-site account manager',
      '3×3 metre exhibition space with table and chairs in the networking area',
      'Two-page A4 advert in the conference brochure',
      '4 passes to the LPGP drinks and canapés reception',
      'Additional delegate passes at a 50% discount for your firm',
      BRANDING, EMAILS, ROOMS,
    ] },
  { id: 'dt-co', group: EVENT, name: 'Co-sponsor', price: 19950,
    bullets: [
      'Moderator or speaker on a panel, subject to availability',
      'A total of 3 delegate passes with full access to the event and networking sessions',
      'Delegate list supplied 2 weeks before the conference',
      '3 LinkedIn advert posts prior to the conference',
      'Dedicated on-site account manager',
      '3×3 metre exhibition space with table and chairs in the networking area',
      'One-page A4 advert in the conference brochure',
      '3 passes to the LPGP drinks and canapés reception',
      'Additional delegate passes at a 50% discount for your firm',
      BRANDING, EMAILS, ROOMS,
    ] },
  { id: 'dt-spotlight', group: EVENT, name: 'Spotlight Presentation', price: 12950,
    bullets: [
      '15-minute case study presentation',
      'Projector access for video or slides',
      'A total of 2 delegate passes, full event access',
      'Delegate list supplied 1 week before the conference',
      '2 LinkedIn advert posts prior to the conference',
      'One-page A4 advert in the conference brochure',
      '1 pass to the LPGP drinks and canapés reception',
      BRANDING, EMAILS, ROOMS,
    ] },
  { id: 'dt-partner', group: EVENT, name: 'Event Partner', price: 10950,
    bullets: [
      'Speaker on a panel, subject to availability',
      'A total of 2 delegate passes, full event access',
      'Delegate list supplied 1 week before the conference',
      '2 LinkedIn advert posts prior to the conference',
      'One-page A4 advert in the conference brochure',
      '1 pass to the LPGP drinks and canapés reception',
      BRANDING, EMAILS, ROOMS,
    ] },
  { id: 'dt-exhibitor', group: EVENT, name: 'Exhibitor', price: 8950,
    bullets: [
      '3×3 metre exhibition space with table and chairs',
      'A total of 2 delegate passes, full event access',
      'Delegate list supplied 1 week before the conference',
      '2 LinkedIn advert posts prior to the conference',
      '2 passes to the LPGP drinks and canapés reception',
      BRANDING, EMAILS, ROOMS,
    ] },
  ...ADDITIONAL_3('dt'),
  { id: 'dt-badges', group: EXTRA, name: 'Badges & Lanyards', price: 14950,
    bullets: [
      'Your logo on every badge and lanyard worn throughout the conference',
      'A total of 2 delegate passes with full event access',
      'Delegate list before the conference: name and company',
      ROOMS, EMAILS,
    ] },
  { id: 'dt-drinks', group: EXTRA, name: 'Drinks Sponsor', price: 10950,
    bullets: [
      '3×3 metre exhibition space with table and chairs',
      'A total of 2 delegate passes',
      'Delegate list supplied 1 week before the conference',
      '2 LinkedIn advert posts prior to the conference',
      '2 passes to the LPGP drinks and canapés reception',
      BRANDING, ROOMS, EMAILS,
    ] },
  { id: 'dt-wifi', group: EXTRA, name: 'WiFi Sponsor', price: 10950,
    bullets: [
      'Your logo and the access code on the main presentation-room slides',
      'Branded as WiFi sponsor on all event marketing material',
      'A total of 2 delegate passes',
      'Delegate list before the conference',
      ROOMS, EMAILS,
    ] },
];

// The Private Debt (Fundraising) and Operational Luxembourg brochures share
// their package wording; Luxembourg adds media partners and has its own prices.
const PD_PLATINUM = (media) => [
  'Moderator or speaker on a panel (subject to availability)',
  '4 delegate passes for sponsor firm, full access to the event & networking sessions',
  'A minimum of 10 one-to-one meeting introductions through LPGP pre-event format',
  '15-minute standalone showcase presentation',
  'Delegate list supplied 4 weeks before the conference',
  '4 LinkedIn advert posts for the sponsor prior to the conference',
  'Branded products/report placed at each delegate seat in the conference room',
  'Dedicated on-site account manager & access to all networking and presentation rooms',
  ...(media ? [MEDIA] : []),
  'Online branding – logo & images of speakers and direct links to sponsor website',
  PD_EMAILS,
  'Two-page A4 advert included into the conference brochure',
  '4 passes to the LPGP drinks and canapés reception after the conference',
  '3x3 metre exhibition space with table and chairs in the networking area',
  'Additional delegate passes at a 50% discount for your firm',
  '12 month rolling banner on LPGP home page (hyperlinked to your website)',
  'Host of the drinks reception after the conference, open to all attendees for one hour',
  'Opportunity to be hosts of the raffle of the day, where a client will win a prize covered by LPGP Connect',
];
const PD_LEAD = (media) => [
  'Moderator or speaker on a panel (subject to availability)',
  '4 delegate passes for sponsor firm, full access to the event and networking sessions',
  'A minimum of 5 one-to-one meeting introductions through LPGP pre-event format',
  '15-minute standalone showcase presentation',
  'Delegate list supplied 3 weeks before the conference',
  '4 LinkedIn advert posts for the sponsor prior to the conference',
  'Branded products/report placed at each delegate seat in the conference room',
  'Dedicated on-site account manager',
  ROOMS, ...(media ? [MEDIA] : []), PD_BRANDING, PD_EMAILS,
  'Two-page A4 advert included into the conference brochure',
  '4 passes to the LPGP drinks and canapés reception after the conference',
  '3x3 metre exhibition space with table and chairs in the networking area',
  'Additional delegate passes at a 50% discount for your firm',
];
const PD_CO = (media) => [
  'Moderator or speaker on a panel (subject to availability)',
  '3 delegate passes for sponsor firm, full access to the event and networking sessions',
  'Delegate list supplied 2 weeks before the conference',
  '3 LinkedIn advert posts for the sponsor prior to the conference',
  'Dedicated on-site account manager',
  ROOMS, ...(media ? [MEDIA] : []), PD_BRANDING, PD_EMAILS,
  'One-page A4 advert included into the conference brochure',
  '3 passes to the LPGP drinks and canapés reception after the conference',
  '3x3 metre exhibition space with table and chairs in the networking area',
  'Additional delegate passes at a 50% discount for your firm',
];
const PD_PARTNER = (media) => [
  'Speaker on a panel (subject to availability)',
  'Delegate list supplied 1 week before the conference',
  '2 LinkedIn advert posts for the sponsor prior to the conference',
  ROOMS, ...(media ? [MEDIA] : []), PD_BRANDING, PD_EMAILS,
  'One-page A4 advert included into the conference brochure',
  '1 pass to the LPGP drinks and canapés reception after the conference',
];
const PD_EXHIBITOR = (media) => [
  '2 delegate passes for sponsor firm, full access to the event and networking sessions',
  '3x3 metre exhibition space with table and chairs in the networking area',
  'Delegate list supplied 1 week before the conference',
  '2 LinkedIn advert posts for the sponsor prior to the conference',
  ROOMS, ...(media ? [MEDIA] : []), PD_BRANDING, PD_EMAILS,
  '2 passes to the LPGP drinks and canapés reception after the conference',
];

const PRIVATE_DEBT = [
  { id: 'pd-platinum', group: EVENT, name: 'Platinum Sponsor', price: 24950, bullets: PD_PLATINUM(false) },
  { id: 'pd-lead', group: EVENT, name: 'Lead Sponsor', price: 15550, bullets: PD_LEAD(false) },
  { id: 'pd-co', group: EVENT, name: 'Co-sponsor', price: 10950, bullets: PD_CO(false) },
  { id: 'pd-partner', group: EVENT, name: 'Event Partner', price: 8550, bullets: PD_PARTNER(false) },
  { id: 'pd-exhibitor', group: EVENT, name: 'Exhibitor', price: 9950, bullets: PD_EXHIBITOR(false) },
  ...ADDITIONAL_3('pd'),
  ...BRANDING_4('pd'),
];

const OPERATIONAL_FUND = [
  { id: 'ofs-platinum', group: EVENT, name: 'Platinum Sponsor', price: 24950, bullets: PD_PLATINUM(true) },
  { id: 'ofs-lead', group: EVENT, name: 'Lead Sponsor', price: 15550, bullets: PD_LEAD(true) },
  { id: 'ofs-co', group: EVENT, name: 'Co-sponsor', price: 10950, bullets: PD_CO(true) },
  { id: 'ofs-partner', group: EVENT, name: 'Event Partner', price: 8550, bullets: PD_PARTNER(true) },
  { id: 'ofs-exhibitor', group: EVENT, name: 'Exhibitor', price: 5950, bullets: PD_EXHIBITOR(true) },
  ...ADDITIONAL_3('ofs'),
  { id: 'ofs-badges', group: EXTRA, name: 'Badges & Lanyards', price: 12950,
    bullets: [
      'Your logo will be present on all badges and lanyards that attendees will wear throughout the conference',
      '2 delegate passes for sponsor firm, full access to the event and networking sessions',
      'Delegate list supplied before the conference (name and company)',
      ROOMS, MEDIA, PD_EMAILS,
    ] },
  { id: 'ofs-wifi', group: EXTRA, name: 'WiFi Sponsor', price: 7950,
    bullets: [
      'An opportunity to be branded as WiFi sponsor',
      'You will be branded on all marketing material associated to the event',
      'Your logo will be present on the main slides in the presentation room announcing the WiFi sponsor, with your logo and the code to access it',
      '2 delegate passes for sponsor firm, full access to the event and networking sessions',
      'Delegate list supplied before the conference (name and company)',
      ROOMS, MEDIA, PD_EMAILS,
    ] },
  { id: 'ofs-drinks', group: EXTRA, name: 'Drinks Sponsor', price: 6950,
    bullets: [
      '2 delegate passes for sponsor firm',
      '3x3 metre exhibition space with table and chairs in the networking area',
      'Delegate list supplied 1 week before the conference',
      '2 LinkedIn advert posts for the sponsor prior to the conference',
      ROOMS, MEDIA, PD_BRANDING, PD_EMAILS,
      '2 passes to the LPGP drinks and canapés reception after the conference',
    ] },
];

const OPERATING_PARTNERS = [
  { id: 'ops-headline', group: EVENT, name: 'Headline Sponsor', price: 55000, note: 'Only one per event',
    bullets: [
      'Moderator or speaker on a panel, first choice of panel, with no other service providers on it',
      '4 delegate passes with full access to the event and networking sessions',
      'A minimum of 5 one-to-one meeting introductions through the LPGP pre-event format',
      '10-minute standalone showcase presentation',
      '3×3 metre exhibition space with table and chairs in the networking area',
      'Delegate list supplied 4 weeks before the conference',
      '4 LinkedIn advert posts prior to the conference',
      '4 passes to the LPGP drinks and canapés reception',
      '12-month rolling banner on the LPGP home page, hyperlinked to your website',
      'The opportunity to host a round table on a topic of your choosing',
      'Dedicated on-site account manager',
      ROOMS, MEDIA, BRANDING, EMAILS,
      'Two-page A4 advert in the conference brochure',
      'Additional delegate passes at a 50% discount for your firm',
      'Host of the drinks reception after the conference, open to all attendees for one hour, including beers, wines and soft drinks',
      'The opportunity to host an episode of Return on Insight, the LPGP podcast for private capital',
    ] },
  { id: 'ops-lead', group: EVENT, name: 'Lead Sponsor', price: 32000,
    bullets: [
      'Moderator or speaker on a panel',
      '3 delegate passes with full access to the event and networking sessions',
      '10-minute standalone showcase presentation',
      '3×3 metre exhibition space with table and chairs in the networking area',
      'Delegate list supplied 3 weeks before the conference',
      '4 LinkedIn advert posts prior to the conference',
      'Dedicated on-site account manager',
      'Two-page A4 advert in the conference brochure',
      '3 passes to the LPGP drinks and canapés reception',
      'Additional delegate passes at a 50% discount for your firm',
      BRANDING, EMAILS, MEDIA, ROOMS,
    ] },
  { id: 'ops-co', group: EVENT, name: 'Co-sponsor', price: 24250,
    bullets: [
      'Speaker on a panel, subject to availability',
      '2 delegate passes with full access to the event and networking sessions',
      '3×3 metre exhibition space with table and chairs in the networking area',
      'Delegate list supplied 2 weeks before the conference',
      '3 LinkedIn advert posts prior to the conference',
      'Dedicated on-site account manager',
      'One-page A4 advert in the conference brochure',
      '2 passes to the LPGP drinks and canapés reception',
      'Additional delegate passes at a 50% discount for your firm',
      BRANDING, EMAILS, MEDIA, ROOMS,
    ] },
  { id: 'ops-spotlight', group: EVENT, name: 'Spotlight Presentation', price: 19950,
    bullets: [
      '15-minute case study presentation',
      'Projector access for video or slides',
      '1 delegate pass, full event access',
      'Delegate list supplied 1 week before the conference',
      '2 LinkedIn advert posts',
      'One-page A4 advert in the conference brochure',
      '1 pass to the LPGP drinks and canapés reception',
      BRANDING, EMAILS, MEDIA, ROOMS,
    ] },
  { id: 'ops-partner', group: EVENT, name: 'Event Partner', price: 19950,
    bullets: [
      'Speaker on a panel, subject to availability',
      '1 delegate pass, full event access',
      'Delegate list supplied 1 week before the conference',
      '2 LinkedIn advert posts',
      'One-page A4 advert in the conference brochure',
      '1 pass to the LPGP drinks and canapés reception',
      BRANDING, EMAILS, MEDIA, ROOMS,
    ] },
  { id: 'ops-exhibitor', group: EVENT, name: 'Exhibitor', price: 15950,
    bullets: [
      '3×3 metre exhibition space with table and chairs',
      '1 delegate pass, full event access',
      'Delegate list supplied 1 week before the conference',
      '2 LinkedIn advert posts',
      '1 pass to the LPGP drinks and canapés reception',
      BRANDING, EMAILS, MEDIA, ROOMS,
    ] },
  ...ADDITIONAL_3('ops'),
  { id: 'ops-badges', group: EXTRA, name: 'Badges & Lanyards', price: 19950,
    bullets: [
      'Your logo on every badge and lanyard worn throughout the conference',
      '1 delegate pass with full event access',
      'Delegate list before the conference: name and company',
      ROOMS, MEDIA, EMAILS,
    ] },
  { id: 'ops-drinks', group: EXTRA, name: 'Drinks Sponsor', price: 19950,
    bullets: [
      'One hour of drinks after the conference, open to all attendees: beers, wines, spirits and canapés included',
      'Branded as drinks sponsor on all event marketing and in the main presentation room',
      '1 delegate pass',
      'Delegate list before the conference',
      ROOMS, MEDIA, EMAILS,
    ] },
  { id: 'ops-lunch', group: EXTRA, name: 'Lunch Sponsor', price: 17950,
    bullets: [
      'Select the menu; lunch is open to all attendees',
      'Branded as lunch sponsor on all event marketing and in the main presentation room',
      '1 delegate pass',
      'Delegate list before the conference',
      ROOMS, MEDIA, EMAILS,
    ] },
  { id: 'ops-wifi', group: EXTRA, name: 'WiFi Sponsor', price: 12950,
    bullets: [
      'Your logo and the access code on the main presentation-room slides',
      'Branded as WiFi sponsor on all event marketing material',
      '1 delegate pass',
      'Delegate list before the conference',
      ROOMS, MEDIA, EMAILS,
    ] },
  ...ROI,
];

const CATALOG = {
  'cfo-coo':            { brochure: 'CFO/COO sponsorship brochure 2027', packages: CFO_COO },
  'data-tech':          { brochure: 'AI, Data & Tech sponsorship brochure 2027', packages: DATA_TECH },
  'private-debt':       { brochure: 'Fundraising sponsorship brochure 2027', packages: PRIVATE_DEBT },
  'operating-partners': { brochure: 'Operating Partners sponsorship brochure 2027', packages: OPERATING_PARTNERS },
  'operational-fund':   { brochure: 'Operational Luxembourg sponsorship brochure 2027', packages: OPERATIONAL_FUND },
};

// Sanity at load: every package has a name, a price or a price range, and bullets
(function verify() {
  for (const [series, c] of Object.entries(CATALOG)) {
    const ids = new Set();
    for (const p of c.packages) {
      if (ids.has(p.id)) throw new Error(`packages-2027: ${series} has ${p.id} twice`);
      ids.add(p.id);
      if (!p.name || !p.group) throw new Error(`packages-2027: ${p.id} has no name or group`);
      if (!(p.price > 0) && !p.price_text) throw new Error(`packages-2027: ${p.id} has no price`);
      if (!p.bullets.length || p.bullets.some((b) => !b || /\s{2}|#/.test(b))) throw new Error(`packages-2027: ${p.id} has a bad bullet`);
      if (new Set(p.bullets).size !== p.bullets.length) throw new Error(`packages-2027: ${p.id} repeats a bullet`);
    }
  }
})();

/**
 * Series from an event's name, for an event not linked to the programme.
 * The same rules as portGuessSeries in public/app.js (and the sales CRM's
 * guessSeries); first match wins.
 */
function guessSeries(eventName) {
  const n = String(eventName || '').toLowerCase();
  if (n.includes('operational fund')) return 'operational-fund';
  if (n.includes('operating partners')) return 'operating-partners';
  if (n.includes('data') && (n.includes('tech') || n.includes('ai'))) return 'data-tech';
  if (/\bcfo\b/.test(n) || /\bcoo\b/.test(n)) return 'cfo-coo';
  if (n.includes('sports')) return 'sports-investing';
  if (n.includes('private debt')) return 'private-debt';
  if (/\bops\b/.test(n)) return 'operating-partners';
  if (/\bdata\s*tech\b/.test(n)) return 'data-tech';
  if (/\bpd\b/.test(n) || n.includes('fundraising')) return 'private-debt';
  if (n.includes('berlin')) return 'private-debt';
  if (n.includes('lux')) return 'operational-fund';
  if (n.includes('switzerland') || n.includes('zurich')) return 'cfo-coo';
  return null;
}

module.exports = { CATALOG_YEAR, CATALOG, guessSeries };
