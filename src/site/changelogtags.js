// The tags on /internal/changelog: which parts of the site each commit is about. A commit can have several, the main one first.
//
// Where a commit's tags come from, the first of these there is:
//   1. what someone picked on the page (changelog_tags in the DIRECTORY)
//   2. REVIEWED, below: every commit up to 2026-12-31, read through and tagged by hand
//   3. the parts its message mentions, worked out by the page (TAGS in public/js/site/internal.js, which has their names and
//      colors too; test/site/changelog.test.js checks that both files have the same tags)
//
//   GET  /api/internal/changelog   { edit, reviewed: { short sha: [tags] }, picked: { sha: [tags] } }
//   POST /api/internal/changelog   { sha, tags: [] | null }   null: back to what it had before anyone picked -> { ok, sha, tags }
import { json } from '../core/util.js';

export const TAG_IDS = ['internal', 'home', 'liveview', 'moderation', 'analytics', 'discord', 'extensions', 'chat', 'combat', 'teams', 'networks',
  'accounts', 'security', 'setup', 'players', 'activity', 'languages', 'mod', 'admin', 'design', 'data', 'docs'];

// "tags: commits", a line that starts further in carrying on the one above; "-" is for commits that are about nothing in particular.
const REVIEWED = `
  mod: 9fd3b5d 0bb3c93 96839fa 0839e86 022b6a9 2619bac 4997c7e 90f5219 6c14bb5 3ae493d 105704f 564d0fe 1de2c56 3099734 68a9b74 2666349
    dfd6c02 7f73d45 8c231cc 54902fe 20e4f8d df871bb c3aa94b 9065eb4 f184adb 59c42ea abf7c86 aba4625 e8fbc19 acf8241 fa5e81a ef6ecea a8a87dd
    4f4bdc6 a46cde8 379a3d4 08d8621 d53a4d3 41b4117 a5aa41d 3ae341e d26f0fc 9b1aaea a539c4e e96a553 8a7e548 b50479e 1819809 017bcf1 3c29180
    0558ee3 33c2646 c07dde9 d4f2d52 5a4ab24 330abf4 16b9218 0cd5293 188787e 5ac7368 d5fa2dc b33faaf f9a3d12 d55334a
  internal: 0ba11c3 0b74e24 f86f195 9efdb88 989721f 4952994 5f7f267 53677fc 0cf1ab0 9d70ba9 0f3d22e 062955c 086f0cd c5cd118 60c5768 f8bbc89
    2811717 e73b90e 233e5ac a082448 f4baed1 a31d094 2cf8b23 a8b1c3c 27ba378 53b5465 29c4b3f c9564f3 a9720b3 862ff58 75316f6 96f75b8 a8d862b
    eda1f05 97bf583 da8cc59 75e25d6 60609a6 3e7dc03 03a49b4 03696d1 a4af1a0 8ec2829 d1d9956 f11d492 dc01512 258498c 4c0a265 2728e69
  activity: 2c5333f b0f41a1 5068bb1 c4dcb02 db5aaa6 50891c8 0b0c7ab 1c78e00 9eb32c3 8f1101f 8d1a68d 0389a5b e963b42 565711f 9f035aa 6e534e6
    6767fd4 92f1c68 c28a5df 60ee936 0f45ddc 9f57db0 f49c4a5 d003fc3 39250dd 5ac07b3 eb92deb 153b1e2 add71ec 52b6233 ee9ef37 25e289b
  design: 970febb 7e30aef af351e1 00c147a 9d0026b 8448052 a6eafdc 4f9a912 00d774b 493afd0 d342473 ae4622d a4639e5 01c19e5 df4fd10 42516ed
    15e4407 dd9daee 5e889f4 5913a50 146caad eb4d0a7 01493e0
  docs: 9546888 27ead53 6a57897 11fce74 5a6cbf0 0d7c735 343cd0b e312aec 6e6c0ae 3968e1b 32d685f 8fb4f63 659905b 45d422c c73cd0b 60bbe4d
    6b2821c 0811d2c b171f72 337db87 4d71aae 6cbb43a b222c45
  home: 121fddd 6f795d2 336b1af 9687e63 3060904 ccd94ab 682edbb 8bdd42a 45c34ff 65d71a5 e5e3fb2 9863c13 1e6bcac ea9be24 527d0f5 66c765f
    8d188cf e7bf63e ac86c2f 6c56651 e4368b3 f9cc3dc 7e3fa53
  discord: 236e5d7 3f62173 2990b09 b28f30e 06057fc 03e65db 9bf4839 f6625c0 d25d3f6 28295fd c8fd73e 52058ae 660fd66 064621a 7623930 b9f23f2
    bef339f
  liveview: c5b9ad2 ae6c06b b677e54 102c188 be3d73b 4ea5370 4dad80d 4a11ceb ac22024 aa9a18a 53fb32a a5978b2 9e34da0
  accounts: fb51cce d39e6bb 232b182 112b08c 0cc28e4 92034fe 065eab8 401f658 031341d 68a53c8
  chat mod: f7ca72c e934609 7da1d20 1768a79 e5472b9 72d0da6 30cddc7 8f4d596 811d445 01d3919
  players: c005a96 ada5b44 f04831b 370ecd4 aa11096 43f5bfb 12f498c 7ce5be9 c4bab02 d0aec3e
  mod docs: 089aced ce69ca8 aae124d db12424 0acc234 9e795be 0e1bc65 b821fa9 7c12c66
  chat: f69d521 0879d51 0d77002 0b8f630 aa4c2ac 74149ee 0022488 f85969e
  -: 500b375 c7447f8 b33e198 428a7e2 c789023 b387a16 55efe8b
  docs mod: 169159a a5865a6 c356261 97559f3 6787cd4 ff467c9 ae18b65
  home liveview: 49d4583 223eedb d6bec21 65aa8e1 fd1baef 8fbb939 6885ba8
  mod liveview: 37d3af7 2dbf817 73601e5 ba71029 b0104dc e51e61d 5184839
  setup: 0e53b6c a3f1e62 69cbaac 0dac986 bd707a5 111ca5b 800f83e
  activity teams: cb19726 38cd992 ec2c95a e6f4b77 b912eae ffd203f
  discord docs: e46a634 320a6c2 fdfde6c d5c2447 5b248a1 0da9d2a
  admin extensions: 330acad 4edb686 628f150 e4155d0 d7595fc
  home design: 175a64e b5e3f13 75cfa5c 9ba84cb 51e6164
  activity design: d978ac4 dbe2436 3d730e6 acea591
  chat activity: 91c18f8 409cdf2 b2675e6 f86a7eb 21f6a09
  combat: 53936c0 cc0732d 8fe0eab 05281b0
  combat networks: f2e84f1 da24e0b a8e50d9 d61fa4e
  design home: 28a32b2 c655330 00e40fc 4d1e2ff
  docs design: e2b97ba d7d9dc2 f2ba1ed f256803
  extensions: 359ede6 ba19e98 5852eec e4285ae
  extensions players: ce4b199 5a8ce7d 17a7d9c 564964c
  liveview admin: ee5276a 7f15ae4 59c920c 4ea6112
  liveview home: 0068d75 9d56c53 2246407 27d10b8
  mod chat: d394607 58e5e10 cde84ab 149462c
  mod liveview moderation: 428f26f 29f36d7 044084e 6dc9b53
  teams: 40e1f66 530019e cce006d 1d09b3e
  activity players: ca3c99e 9ecaeb3 84a7b9a
  admin: f25d31b 0151273 e537d10
  chat accounts: 7c11d44 3411d34 a2a348f
  chat admin: f70ccf0 7e31800 25e4424
  combat teams: 1c9eaa5 5b532db bcf6f67
  design activity: 879500c dbe1255 9cfd4a5
  discord players: 0374b90 8e53d9f 87f8fd6
  extensions combat: 849c42c dfc516b 8bd3dda
  mod design: 1dc8e76 be2af1f 0647cfb
  mod moderation: 6ced0c9 c824062 9bdf501
  networks activity: 83301e2 552d665 534ba0e
  players extensions: 3332f0f e3af3e7 1431578
  security mod: fc71b92 d7654c0 5d424f4
  teams admin: cb8e577 b164115 57c2bca
  accounts chat: d91c74d 3487bad
  accounts moderation: 8893c0b 12a9686
  activity mod: 1d0d412 6c4cde3
  activity networks: 916e66d ed55fd9
  admin activity: 110470b 894f34e
  admin design: 302537a 83a9a9c
  admin internal: 4bbef5e ad45999
  admin mod: 0bdffe4 565abb6
  admin players: 9e2ff17 d55a7b6
  analytics admin: 8117ea7 8ecbcb1
  chat combat: ad10fe9 0083441
  chat combat players: a8f186c 9919327
  chat teams: f205bdb 4cd210e
  chat teams mod: 530e049 2263873
  combat admin: 71b4636 8a3252f
  combat extensions: 5f898b3 87d227f
  data: fe8405d c51004e
  extensions players mod: 4de0840 04d3f0b
  home accounts: db90237 14fad13
  home chat: 677deb1 e714b56
  home security: c742665 a9df596
  internal docs: 4981bfe 5c7fb9e
  internal languages: d6bebd4 2e4594b
  languages: 3138aaf 962fa59
  languages admin: f5a05ca 766bc36
  liveview accounts: a776839 9390b0f
  liveview mod: 4261e90 2366a77
  mod admin: 4ecf9f7 75de1aa
  mod liveview security: 41c1864 14fde1a
  mod security: e2c56be c633de1
  networks docs: ed59d3e 57375dc
  players mod: 01cb414 72eab84
  setup networks: a727c76 0dc4c65
  teams docs: be90c7a 954d98f
  accounts admin: 2c9bbd0
  accounts design: bc3e4df
  accounts home design: cfaf7ed
  accounts liveview: 6c0ce9d
  accounts setup: b621af8
  activity admin: 2192415
  activity analytics: 72809f0
  activity chat: c3e6d24
  activity chat players: 10ca274
  activity combat: a928812
  activity extensions: e09c622
  activity players chat: 520402c
  activity players extensions: 6b3f653
  activity setup: f135525
  admin activity combat: 613c13f
  admin activity players: 2ab4eb9
  admin chat: 34a0d78
  admin chat combat liveview: 8416150
  admin chat liveview: a602631
  admin combat: 255a5c0
  admin data: 66d7a99
  admin discord: 82a095e
  admin discord design: 64c7314
  admin home extensions design: 7677b66
  admin mod discord: a010777
  admin players extensions: a480825
  admin players teams: d28416e
  admin teams: 4b941e5
  admin teams extensions: cad1b6e
  analytics: 208a102
  analytics design activity: d31adcd
  analytics docs: 9b00424
  analytics extensions: eb3f1ca
  chat analytics: 28ced13
  chat docs: 4be5170
  chat liveview mod: 2cee774
  chat players: 4f28075
  combat extensions players teams: 45fcc58
  combat home languages: 7de7ebc
  combat languages: f865318
  combat networks teams: 1d1984d
  combat players: 5d08f99
  combat teams activity: 3aacd2e
  data combat: fc8529d
  data languages: 68e3d41
  design accounts discord: 10d7cc9
  design chat: ce1ccc1
  design chat teams: cdfcf49
  design mod: b2be9cd
  discord admin: 6929481
  discord design: abf30a0
  discord languages: 2b0893c
  discord mod: 611965d
  discord networks: 0b593cb
  docs chat: 3f55cc7
  docs chat mod: 58d44c7
  docs extensions combat: 67b9a39
  docs home: 4fbee73
  docs internal: b893146
  docs liveview: 952151c
  docs liveview mod: d309a9a
  docs mod security: fa72f15
  docs setup: 054cf7b
  extensions activity: 2c131e9
  extensions admin: 263beda
  extensions combat players mod: b194694
  extensions internal: cdb80c5
  extensions languages: eb0ad87
  extensions mod: b6f62eb
  extensions players admin: 36299de
  extensions teams: 8f1d73a
  extensions teams admin mod: 7b5eb4c
  home activity: 272d357
  home design admin: 562ea9a
  home discord: 724c986
  home liveview docs: dfb5ac7
  home moderation admin: b1f1a45
  internal accounts: 4da517b
  internal design: f138e53
  internal home: 23b63b0
  languages activity chat combat: 3d8b212
  languages admin setup: e80da62
  languages design: 38988c9
  languages home: ecf793d
  liveview chat mod: e4b1d91
  liveview combat analytics: 337763a
  liveview home admin: 035ad0a
  liveview mod chat: 1d95c5f
  liveview moderation: 54af0b1
  liveview networks: c29023f
  liveview players networks: 5eb8ce5
  mod accounts chat: 2b7b325
  mod activity: ab5c4ef
  mod activity admin combat: 1ce55d2
  mod activity extensions: 465c8cc
  mod admin accounts: 2615430
  mod admin combat: bc82d63
  mod admin security: 96acaaf
  mod chat liveview: 2778b24
  mod extensions: eca1b3b
  mod home: 03c35d8
  mod home liveview: 5ab9e6e
  mod liveview accounts: 36e71ab
  mod liveview chat: f3f9578
  mod moderation teams: d3c0e33
  mod networks: d2c257d
  mod security docs: be20173
  mod setup: ca84444
  mod setup admin: 4d1af01
  moderation: 007c5ba
  moderation accounts: 198f669
  networks activity design: d8829dc
  networks data docs: dad3657
  networks design: 0ef13ef
  networks liveview docs: 74bc35e
  networks teams activity: dd2fef3
  players activity data: 7374da4
  players admin: f804d06
  players design: 91964c2
  players extensions teams: 1373457
  players languages: 98fb6db
  players teams activity: c203813
  security: be9aca4
  security activity: 9cdd1d8
  security combat: 02945f9
  security discord: 8f5b9b4
  security docs: 3affcec
  security liveview discord: 804e5eb
  security mod accounts: 1aad6e2
  setup accounts: f6c542b
  setup accounts design: bc6d3d7
  setup data: cc81aeb
  setup design: f8c6521
  setup docs: 78c5815
  setup languages: d1d9a5d
  setup security: 14d3fc6
  setup teams discord: 9331763
  teams activity chat: cfd5f65
  teams chat: f181d89
  teams chat design: b94037f
  teams players: 2db08a3
`;

export function reviewed() {
  const out = {};
  for (const line of REVIEWED.replace(/\n {3,}/g, ' ').trim().split('\n')) {
    const [tags, commits] = line.trim().split(': ');
    for (const sha of commits.split(' ')) out[sha] = tags === '-' ? [] : tags.split(' ');
  }
  return out;
}

const clean = (list) => [...new Set(list)].filter((t) => TAG_IDS.includes(t));

// Whoever was given the page may change tags. Someone who only sees it by a temporary link may not (src/site/insiders.js).
const mayTag = (me) => !me.until || me.own.includes('changelog');

export async function changelogTags(env, me) {
  const { results } = await env.DIRECTORY.prepare('SELECT sha, tags FROM changelog_tags').all();
  return { edit: mayTag(me), reviewed: reviewed(), picked: Object.fromEntries(results.map((r) => [r.sha, clean(r.tags.split(','))])) };
}

export async function changeTags(env, me, b) {
  if (!mayTag(me)) return json({ error: 'You can look at the changelog, but not change its tags.' }, 403);
  if (typeof b.sha !== 'string' || !/^[0-9a-f]{40}$/.test(b.sha)) return json({ error: 'expected sha: a commit’s full id' }, 400);
  if (b.tags === null) {
    await env.DIRECTORY.prepare('DELETE FROM changelog_tags WHERE sha = ?').bind(b.sha).run();
  } else {
    if (!Array.isArray(b.tags) || !b.tags.every((t) => TAG_IDS.includes(t))) return json({ error: 'There’s no such tag. Reload the page.' }, 400);
    await env.DIRECTORY.prepare(`INSERT INTO changelog_tags (sha, tags, set_by, set_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (sha) DO UPDATE SET tags = excluded.tags, set_by = excluded.set_by, set_at = excluded.set_at`)
      .bind(b.sha, clean(b.tags).join(','), me.email, Math.floor(Date.now() / 1000)).run();
  }
  const tags = b.tags && clean(b.tags);
  console.log(`internal: ${me.email} tagged ${b.sha.slice(0, 7)} ${tags ? tags.join(', ') || 'with nothing' : 'as it was'}`);
  return json({ ok: true, sha: b.sha, tags });
}
