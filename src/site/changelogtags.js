// The tags on /internals/changelog: which parts of the site each commit is about. A commit can have several, the main one first.
//
// Where a commit's tags come from, the first of these there is:
//   1. what someone picked on the page (changelog_tags in the DIRECTORY)
//   2. REVIEWED, below: every commit up to 2027-01-01, read through and tagged by hand
//   3. the parts its message mentions, worked out by the page (TAGS in public/js/site/internal.js, which has their names and
//      colors too; test/site/changelog.test.js checks that both files have the same tags)
//
//   GET  /api/internal/changelog   { edit, reviewed: { short sha: [tags] }, picked: { sha: [tags] } }
//   POST /api/internal/changelog   { sha, tags: [] | null }   null: back to what it had before anyone picked -> { ok, sha, tags }
import { json } from '../core/util.js';

export const TAG_IDS = ['internal', 'home', 'liveview', 'moderation', 'analytics', 'discord', 'extensions', 'chat', 'combat', 'teams', 'networks',
  'accounts', 'security', 'setup', 'players', 'activity', 'languages', 'mod', 'admin', 'design', 'data', 'docs', 'seo', 'merge', 'fixes'];

// "tags: commits", a line that starts further in carrying on the one above. "merge" and
// "fixes" say what kind of commit it is, so they come after the parts of the site. "fixes" is for commits that are mainly a fix, or say so in their title.
const REVIEWED = `
  mod: 43eec60 918b52a 9fd3b5d 0bb3c93 96839fa 022b6a9 2619bac 4997c7e 90f5219 6c14bb5 3ae493d 105704f 564d0fe 1de2c56 3099734 68a9b74
    2666349 dfd6c02 7f73d45 8c231cc 54902fe 20e4f8d df871bb c3aa94b 9065eb4 f184adb 59c42ea abf7c86 aba4625 e8fbc19 acf8241 fa5e81a ef6ecea
    a8a87dd 4f4bdc6 a46cde8 379a3d4 08d8621 d53a4d3 41b4117 a5aa41d d26f0fc 9b1aaea a539c4e e96a553 8a7e548 b50479e 1819809 017bcf1 3c29180
    0558ee3 c07dde9 d4f2d52 5a4ab24 330abf4 16b9218 0cd5293 188787e 5ac7368 b33faaf f9a3d12
  internal: 81fb3ff 448d0ee 417928f df96bf9 0ba11c3 0b74e24 f86f195 9efdb88 989721f 4952994 5f7f267 53677fc 0cf1ab0 9d70ba9 0f3d22e 062955c
    086f0cd c5cd118 60c5768 f8bbc89 2811717 e73b90e 233e5ac a082448 f4baed1 a31d094 2cf8b23 27ba378 53b5465 c9564f3 a9720b3 862ff58 75316f6
    96f75b8 a8d862b eda1f05 97bf583 da8cc59 75e25d6 60609a6 3e7dc03 03a49b4 03696d1 a4af1a0 8ec2829 d1d9956 f11d492 dc01512 258498c 4c0a265
    2728e69
  activity: 2c5333f c4dcb02 db5aaa6 0b0c7ab 8f1101f 8d1a68d 0389a5b e963b42 565711f 6e534e6 6767fd4 92f1c68 c28a5df 0f45ddc f49c4a5 d003fc3
    39250dd 5ac07b3 eb92deb 153b1e2 add71ec 52b6233 ee9ef37 25e289b
  docs: 9546888 27ead53 6a57897 11fce74 5a6cbf0 0d7c735 343cd0b e312aec 6e6c0ae 3968e1b 32d685f 8fb4f63 659905b 45d422c c73cd0b 60bbe4d
    6b2821c 0811d2c b171f72 337db87 4d71aae 6cbb43a b222c45
  home: 121fddd 6f795d2 336b1af ccd94ab 682edbb 8bdd42a 45c34ff 65d71a5 e5e3fb2 9863c13 ea9be24 527d0f5 66c765f 8d188cf e7bf63e ac86c2f
    e4368b3 f9cc3dc 7e3fa53
  design: 625ca79 970febb 7e30aef af351e1 00c147a a6eafdc 4f9a912 00d774b 493afd0 d342473 01c19e5 42516ed 15e4407 dd9daee 5913a50 146caad
    eb4d0a7 01493e0
  accounts: 60c184d 7caf549 fb51cce 232b182 112b08c 0cc28e4 92034fe 065eab8 401f658 031341d 68a53c8
  discord: 3f62173 2990b09 f6625c0 d25d3f6 28295fd c8fd73e 52058ae 064621a 7623930 bef339f
  liveview: c5b9ad2 be3d73b 4ea5370 4dad80d 4a11ceb ac22024 aa9a18a 53fb32a a5978b2 9e34da0
  mod docs: 089aced ce69ca8 aae124d db12424 0acc234 9e795be 0e1bc65 b821fa9 7c12c66
  activity fixes: b0f41a1 5068bb1 50891c8 1c78e00 9eb32c3 9f035aa 60ee936 9f57db0
  combat: 1ef125e 40dc28a e1f3dbf f84349e 35cf418 cc0732d 8fe0eab 05281b0
  setup: 76822d1 68f7ccc a3f1e62 69cbaac 0dac986 bd707a5 111ca5b 800f83e
  chat: 9da64aa 0c23376 cdf2388 0915c64 13b3c0f 0b8f630 0022488
  chat mod: f7ca72c e934609 7da1d20 e5472b9 72d0da6 30cddc7 01d3919
  chat fixes: fb69cc8 f69d521 0879d51 0d77002 aa4c2ac 74149ee
  discord fixes: 236e5d7 b28f30e 06057fc 03e65db 9bf4839 660fd66
  docs mod: 169159a c356261 97559f3 6787cd4 ff467c9 ae18b65
  merge: 500b375 c7447f8 b33e198 c789023 b387a16 55efe8b
  players fixes: c005a96 ada5b44 370ecd4 43f5bfb 428a7e2 c4bab02
  design fixes: 9d0026b 8448052 ae4622d df4fd10 5e889f4
  home liveview: d6bec21 65aa8e1 fd1baef 8fbb939 6885ba8
  mod fixes: 0839e86 3ae341e 33c2646 d5fa2dc d55334a
  players: f04831b aa11096 12f498c 7ce5be9 d0aec3e
  activity design: d978ac4 dbe2436 3d730e6 acea591
  activity teams: ec2c95a e6f4b77 b912eae ffd203f
  admin extensions: 330acad 4edb686 628f150 d7595fc
  chat activity: 91c18f8 409cdf2 f86a7eb 21f6a09
  design home: 28a32b2 c655330 00e40fc 4d1e2ff
  docs design: e2b97ba d7d9dc2 f2ba1ed f256803
  home design: 175a64e b5e3f13 75cfa5c 51e6164
  liveview admin: ee5276a 7f15ae4 59c920c 4ea6112
  mod chat: d394607 58e5e10 cde84ab 149462c
  mod liveview fixes: 73601e5 b0104dc e51e61d 5184839
  mod liveview moderation fixes: 428f26f 29f36d7 044084e 6dc9b53
  players extensions: 9f50152 3332f0f e3af3e7 1431578
  activity teams fixes: 3263b2c cb19726 38cd992
  chat accounts: 7c11d44 3411d34 a2a348f
  chat admin: f70ccf0 7e31800 25e4424
  chat mod fixes: 1768a79 8f4d596 811d445
  combat networks: f2e84f1 a8e50d9 d61fa4e
  discord docs: fdfde6c 5b248a1 0da9d2a
  discord docs fixes: e46a634 320a6c2 d5c2447
  discord players fixes: 0374b90 8e53d9f 87f8fd6
  extensions: ba19e98 5852eec e4285ae
  extensions players: 5a8ce7d 17a7d9c 564964c
  liveview fixes: ae6c06b b677e54 102c188
  mod liveview: 37d3af7 2dbf817 ba71029
  security mod: fc71b92 d7654c0 5d424f4
  teams admin: cb8e577 b164115 57c2bca
  activity chat: fcc8931 c3e6d24
  activity mod: 1d0d412 6c4cde3
  activity networks: 916e66d ed55fd9
  activity players: 9ecaeb3 84a7b9a
  admin: 0151273 e537d10
  admin fixes: daaada8 f25d31b
  admin internal: 4bbef5e ad45999
  admin players fixes: 9e2ff17 d55a7b6
  analytics admin: 8117ea7 8ecbcb1
  chat combat: ad10fe9 0083441
  chat combat players: a8f186c 9919327
  chat networks: fa0b1a7 db54967
  chat teams: f205bdb 4cd210e
  combat admin: 71b4636 8a3252f
  combat extensions: 5f898b3 87d227f
  combat teams: 1c9eaa5 5b532db
  design activity: 879500c 9cfd4a5
  extensions combat fixes: 849c42c dfc516b
  extensions players mod: 4de0840 04d3f0b
  home fixes: 3060904 9687e63
  home liveview fixes: 49d4583 223eedb
  home security: c742665 a9df596
  internal analytics: aab6204 880c2fb
  internal fixes: a8b1c3c 29c4b3f
  languages admin: f5a05ca 766bc36
  liveview accounts fixes: a776839 9390b0f
  liveview home: 0068d75 2246407
  mod design: 1dc8e76 be2af1f
  mod liveview security: 41c1864 14fde1a
  mod moderation fixes: 6ced0c9 c824062
  mod networks: 9aac129 d2c257d
  mod security: e2c56be c633de1
  mod setup: ae1e45c ca84444
  networks activity: 552d665 534ba0e
  players mod: 01cb414 72eab84
  seo home: 1e6bcac 6c56651
  setup networks: a727c76 0dc4c65
  teams: cce006d 1d09b3e
  teams fixes: 40e1f66 530019e
  accounts admin: 2c9bbd0
  accounts chat: d91c74d
  accounts chat merge: 3487bad
  accounts design: bc3e4df
  accounts fixes: d39e6bb
  accounts home design: cfaf7ed
  accounts liveview: 6c0ce9d
  accounts moderation: 8893c0b
  accounts moderation fixes: 12a9686
  accounts seo fixes: db90237
  accounts setup: b621af8
  activity admin: 2192415
  activity analytics: 72809f0
  activity chat players fixes: 10ca274
  activity combat: a928812
  activity extensions: e09c622
  activity players chat: 520402c
  activity players extensions: 6b3f653
  activity players fixes: ca3c99e
  activity setup: f135525
  admin activity: 894f34e
  admin activity combat: 613c13f
  admin activity fixes: 110470b
  admin activity players: 2ab4eb9
  admin chat: 34a0d78
  admin chat combat liveview: 8416150
  admin chat liveview: a602631
  admin combat: 255a5c0
  admin data: 66d7a99
  admin design: 302537a
  admin design fixes: 83a9a9c
  admin discord: 82a095e
  admin discord design: 64c7314
  admin extensions fixes: e4155d0
  admin home extensions design: 7677b66
  admin mod: 565abb6
  admin mod discord: a010777
  admin mod fixes: 0bdffe4
  admin players extensions: a480825
  admin players teams fixes: d28416e
  admin teams extensions: cad1b6e
  admin teams fixes: 4b941e5
  analytics: 208a102
  analytics design activity: d31adcd
  analytics docs fixes: 9b00424
  analytics extensions fixes: eb3f1ca
  chat activity fixes: b2675e6
  chat analytics: 28ced13
  chat combat admin: c27ba53
  chat docs fixes: 4be5170
  chat liveview mod: 2cee774
  chat merge: f85969e
  chat players: 4f28075
  chat teams mod: 530e049
  chat teams mod fixes: 2263873
  combat extensions players teams: 45fcc58
  combat fixes: 53936c0
  combat home languages fixes: 7de7ebc
  combat languages fixes: f865318
  combat networks fixes: da24e0b
  combat networks teams: 1d1984d
  combat players merge: 5d08f99
  combat teams activity: 3aacd2e
  combat teams fixes: bcf6f67
  data: c51004e
  data combat fixes: fc8529d
  data fixes: fe8405d
  data languages fixes: 68e3d41
  design accounts discord: 10d7cc9
  design activity fixes: dbe1255
  design chat: ce1ccc1
  design chat teams: cdfcf49
  design mod fixes: b2be9cd
  design seo: a4639e5
  design teams fixes: 3ad67d4
  discord admin: 6929481
  discord design: abf30a0
  discord languages fixes: 2b0893c
  discord merge: b9f23f2
  discord mod: 611965d
  discord networks fixes: 0b593cb
  docs chat: 3f55cc7
  docs chat mod: 58d44c7
  docs extensions combat: 67b9a39
  docs home: 4fbee73
  docs internal: b893146
  docs liveview: 952151c
  docs liveview mod: d309a9a
  docs mod fixes: a5865a6
  docs mod security: fa72f15
  docs setup: 054cf7b
  extensions activity fixes: 2c131e9
  extensions admin: 263beda
  extensions combat: 8bd3dda
  extensions combat players mod: b194694
  extensions fixes: 359ede6
  extensions internal: cdb80c5
  extensions languages: eb0ad87
  extensions mod: b6f62eb
  extensions players admin: 36299de
  extensions players fixes: ce4b199
  extensions teams: 8f1d73a
  extensions teams admin mod: 7b5eb4c
  fixes: b157e33
  home accounts: 14fad13
  home activity: 272d357
  home chat: 677deb1
  home chat fixes: e714b56
  home design admin: 562ea9a
  home design combat languages fixes: 61d5a25
  home design fixes: 9ba84cb
  home discord: 724c986
  home liveview docs fixes: dfb5ac7
  home moderation admin: b1f1a45
  internal accounts: 4da517b
  internal design: f138e53
  internal docs: 4981bfe
  internal docs fixes: 5c7fb9e
  internal home: 23b63b0
  internal languages: 2e4594b
  internal languages fixes: d6bebd4
  languages: 962fa59
  languages activity chat combat: 3d8b212
  languages admin setup: e80da62
  languages design: 38988c9
  languages fixes: 3138aaf
  languages home: ecf793d
  liveview chat mod: e4b1d91
  liveview combat analytics: 337763a
  liveview home admin fixes: 035ad0a
  liveview home fixes: 9d56c53
  liveview home merge: 27d10b8
  liveview mod: 2366a77
  liveview mod chat: 1d95c5f
  liveview mod fixes: 4261e90
  liveview moderation: 54af0b1
  liveview networks fixes: c29023f
  liveview players networks: 5eb8ce5
  mod accounts chat: 2b7b325
  mod activity: ab5c4ef
  mod activity admin combat: 1ce55d2
  mod activity extensions: 465c8cc
  mod admin: 4ecf9f7
  mod admin accounts fixes: 2615430
  mod admin combat: bc82d63
  mod admin fixes: 75de1aa
  mod admin security: 96acaaf
  mod chat liveview: 2778b24
  mod design fixes: 0647cfb
  mod extensions: eca1b3b
  mod home: 03c35d8
  mod home liveview: 5ab9e6e
  mod liveview accounts: 36e71ab
  mod liveview chat: f3f9578
  mod moderation: 9bdf501
  mod moderation teams: d3c0e33
  mod security docs: be20173
  mod setup admin: 4d1af01
  moderation: 007c5ba
  moderation accounts: 198f669
  networks activity design: d8829dc
  networks activity fixes: 83301e2
  networks data docs: dad3657
  networks design: 0ef13ef
  networks docs: 57375dc
  networks docs fixes: ed59d3e
  networks liveview docs: 74bc35e
  networks teams activity fixes: dd2fef3
  players activity data: 7374da4
  players admin: f804d06
  players design: 91964c2
  players extensions teams: 1373457
  players languages fixes: 98fb6db
  players teams activity: c203813
  security: be9aca4
  security activity: 9cdd1d8
  security combat: 02945f9
  security discord: 8f5b9b4
  security docs: 3affcec
  security liveview discord fixes: 804e5eb
  security mod accounts: 1aad6e2
  seo mod fixes: 7c4584b
  setup accounts: f6c542b
  setup accounts design: bc6d3d7
  setup data: cc81aeb
  setup design fixes: f8c6521
  setup docs: 78c5815
  setup fixes: 0e53b6c
  setup languages: d1d9a5d
  setup security: 14d3fc6
  setup teams discord: 9331763
  teams activity chat: cfd5f65
  teams chat: f181d89
  teams chat design: b94037f
  teams docs: 954d98f
  teams docs fixes: be90c7a
  teams players fixes: 2db08a3
`;

export function reviewed() {
  const out = {};
  for (const line of REVIEWED.replace(/\n {3,}/g, ' ').trim().split('\n')) {
    const [tags, commits] = line.trim().split(': ');
    for (const sha of commits.split(' ')) out[sha] = tags.split(' ');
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
