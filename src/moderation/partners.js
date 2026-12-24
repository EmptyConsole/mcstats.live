// The servers mcstats partners with: the ones under "Our partners" on the landing page (public/index.html, whose banners are
// written there by hand), in the same order. Being here is what gives a server a partner's rewinds (plan.js): longer, kept
// for longer, and players recorded for minutes. test/moderation/partners.test.js fails when the two lists differ.
//
// id is the server's own (DIRECTORY servers.id), which stays when its address changes and is never another server's; slug
// is where its banner links. To add one: its banner in index.html and its art in public/partners/, and a line here.
// A server that isn't shown there, one that pays for instance, is given the same on its Admin → Server page.
export const PARTNERS = [
  { id: '83bcd760c3c433c9', slug: 'wysterncraft', name: 'WysternCraft' },
  { id: '781d18e6a1dc8825', slug: 'plex-smp', name: 'PLEX SMP' },
];

export const isPartner = (id) => !!id && PARTNERS.some((p) => p.id === id);
