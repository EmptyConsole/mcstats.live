# Liveview protocol

What travels between the server mod and the Liveview tab, and how. The mod's side is
`src/main/java/dev/mcserverstats/liveview` (the messages are built in `hub/Messages.java`, the connection is
`relay/RelayLink.java`); the dashboard's relay is `src/live/liveview.js`; the page is `public/js/dashboard/liveview.js`.

[Rewinds](#rewinds-2260), the recordings on Admin → Moderation, are drawn from the same messages and have a part here too. What the
mod uploads besides (chat, deaths, gear and the rest) is described in [README.md](README.md).

Protocol version: `1`. The mod says it in `hello`; a page that sends a different `protocol` is dropped.

## Transport

The page never talks to the Minecraft server. Three connections are involved:

```
page  ── WebSocket /api/liveview/ws ──►  LiveRelay (a Durable Object)  ◄── WebSocket /api/ingest/liveview ──  mod
page  ── GET /api/liveview/assets/… ──►  Worker ─► LiveRelay ─► (same socket) ─► mod      (cached afterwards)
Worker ── web chat connection (/api/ingest/link) ──► mod      "someone wants to watch", "check this key"
```

- The mod opens its Liveview socket only when asked to over the web chat connection (`{"type":"liveview_open"}`),
  and closes it a minute after the last viewer leaves. From 2.8.0 the web chat connection is open whenever
  Liveview is on, even with `web_chat=false`; the mod then sends `X-MCS-Web-Chat: off` when connecting, and the
  Worker refuses chat on it.
- **Mod → relay**, binary: `0x01`, then for each viewer with something waiting: `u16` viewer number, `u32` length,
  and that many bytes of **frames**. The relay passes each viewer's bytes on as one binary message, untouched.
  One such message goes out at most every 50 ms, for all viewers together.
- A **frame** is `u8` kind, `u32` length (big-endian), payload. Kind `0` is a UTF-8 JSON object with a `type`
  string (everything under "Messages" below); kind `1` is a binary section frame (see Binary section frame).
- **Mod → relay**, binary `0x02`: a piece of an asset: `u32` request id, `u8` flags (1 last piece, 2 no such
  asset), `u16` content type length, content type, bytes.
- **Mod → relay**, text: `ping`; `x{"v":3,"code":"bad_message"}` to drop a viewer (`code`: `bad_message`,
  `oversize`, `protocol_mismatch`, `off`, and for a [home page demo](#the-home-pages-demo-2230) `busy`).
- **Relay → mod**, text, told apart by the first character: `o{"v":3,"who":"a@b.c","control":false}` a viewer
  opened the page; `g3` viewer 3 left; `c{"v":3,"on":true}` viewer 3 switched controls on or off;
  `m3 {…}` a message from viewer 3's page, as the page sent it; `a{"id":7,"name":"<sha256>.png"}` an asset
  is wanted; `pong`.
- **Relay → mod**, binary `0x03` (2.25.0): what the dashboard's copy of a place has; see
  [the home page's demo](#the-home-pages-demo-2230).
- **Page → relay**, text: JSON messages of at most 8 KiB. `{"type":"arm","on":true}` is answered by the relay
  itself (`{"type":"armed","on","reason"?}`); everything else is passed to the mod.
- **Relay → page**, text: `{"type":"relay","state":"waiting"|"up"}` and `armed`. Close codes: 4400 the mod
  refused a message, 4429 too many pages (8), 4502 the mod's socket ended (server stopped, viewer key replaced,
  Liveview turned off), 4503 the server isn't connected to the dashboard, 4504 it didn't open its socket in time.
- Section payloads are zlib (`java.util.zip.Deflater`); JSON frames are not compressed.

Pages ignore unknown `type` values, and so does the mod (with one log line per type).

### Networks (2.18.0)

On a network (several servers behind a proxy on one mcstats page), the mod's `/api/ingest/liveview` socket carries
`X-MCS-Backend: <name>` (its `backend=` line, absent on a single server), and the Worker connects it to that backend's
own relay. Pages say which backend they're watching with `?backend=<name>` on `/api/liveview`, `/api/liveview/unlock`,
`/api/liveview/ws` and `/api/liveview/assets/…`. Nothing in the frames changes.

## Keys and who may do what

Nothing here is a login: the dashboard has already signed the person in (their mcstats account) and checked the
account has its Liveview permission (and, for controls, its Liveview controls permission).

**From 2.22.0** that's all it takes. The mod says so with `"roles":true` in
`{"type":"liveview","roles":true,"enabled","control","viewer_key","control_key","access":{…}}` (sent when the web chat
connection opens and whenever anything in it changes). It accepts every `o` and, unless `liveview_control=false`, every
`c`: the Worker sends them only for accounts that may. While someone watches, the relay looks at the permissions again
every 15 seconds and sends `g` or `c…"on":false` for an account that lost one. Keys and `access` are still sent, and
mean nothing to a Worker that knows `roles`.

**Before 2.22.0** (no `roles`) the mod keeps its own list of accounts it lets in on top of that, sent as
`access: {"a@b.c":"viewer"|"control"}`. The dashboard never adds to it, and
the mod checks it again itself: a viewer whose account isn't on it is dropped with `x…"code":"denied"` (close
code 4403), and `c` only switches controls on for an account listed as `control`. Accounts get on the list by
entering a key, or by an operator's `/liveview access` command:

- **Watching** needs the viewer key. `POST /api/liveview/unlock {"level":"viewer","key":"…"}` sends the key down
  the web chat connection (`{"type":"liveview_key","id","level","key","who"}`); the mod checks it against the
  hash in `config/mcstats-liveview.json`, puts the account on its list if it's right, sends the new list, and
  answers `{"type":"ack","id","ok","error"?}` with `error` one of `wrong`, `not_set`, `limited` (5 wrong tries a
  minute per account), `off`.
- **Controls** need the control key, entered the same way with `"level":"control"`.

**With any version** controls have to be switched
  on for each connection: the page sends `arm`, the relay checks the account may use controls, and tells
  the mod with `c`. The mod only then accepts `command` and `container_move` from that viewer, and reports
  `control` in every `status`. A new connection always starts with controls off.

## The home page's demo (2.23.0)

mcstats.live's home page shows one server's world to its visitors. They are viewers like any other on the mod's socket,
opened with a box they're held to:

```
o{"v":1000,"who":"mcstats.live home page","control":false,
  "demo":{"dimension":"minecraft:overworld","x":0,"y":64,"z":0,"radius":1000}}
```

The mod says it can do this with `"demo":true` in `{"type":"liveview",…}`; the Worker never sends a `demo` to one that
hasn't, since it would show an older mod's whole world. A `demo` the mod can't read is refused (`bad_message`), never
opened without its box. `hub/Demo.java` is the whole of it:

- **What the page may send**: `camera`, `subscribe_inventory`, `unsubscribe_inventory`, `open_container` and
  `close_container`. Anything else is ignored, and `c` never gives a demo controls. The Worker has the same list.
- **Where**: the camera stops at the box's edge (`radius`, at most 1000 blocks each way from the place, up and down too), and
  players, entities, particles, containers and inventories outside it aren't sent. Neither are players who are spectators,
  invisible or vanished.
- **Coordinates**: positions both ways are measured from the corner of the chunk section the place is in, so
  the page never learns where in the world it is. `hello` carries `"demo":{"radius","x","y","z"}` (the place itself, 0 to 16 on each
  axis), and `status` has no `spawn` but `"pending"`, how much terrain round the camera is still to come.
- **The server comes first**: chunks around a demo's camera are only read, never generated or ticked. All demos together get at
  most 64 KiB in a batch, after the admins. When ticks have averaged over 45 ms for 30 seconds, every demo is dropped with `busy`; from
  2.28.1 those with `"terrain":"copied"` or `"keep"` (below), which cost next to nothing, only over 55 ms.
- **Moving to another place** is another `o` with the same number.
- With `"copy":true` in `demo` the viewer is the dashboard making the copy it shows when the places are full (src/live/democopy.js):
  faces no light reaches are left out, except within 64 blocks of the place (32 before 2.28.1) and on sea and lake beds. From 2.28.1 what light
  can get to without going through a solid block, within the section, is there whole: the dark corners of a lit room.

**The ground from the copy (2.25.0).** The dashboard has the terrain already, in that copy, so a visitor needn't be sent it from
the server. A mod that can do this says `"keeps":true` beside `"demo"`. Then (src/live/demokeep.js):

- a visitor is opened with `"terrain":"copied"` in `demo`. It is sent players, mobs, particles, containers and inventories as
  before, and no `window` or section frames; no chunks are loaded for it, and its `"pending"` is 0. Its page draws
  the copy's tiles.
- the dashboard opens one more viewer for the place, with `"terrain":"keep"`, and tells the mod what the copy has in binary
  frames: `0x03`, `u16` viewer, `u8` flags (1 last), then for each section `i16` x, y and z (in sections, measured as
  above) and its `i64` hash. The mod reads nothing for it until the last has come. It then sends the section frames
  around the place whose hash is another one or isn't there, and after that each one that changes. It's sent no players or mobs.
- section frames for `keep` and for `"copy":true` have flag 32 (`FLAG_HASH`) and the section's `i64` hash between the dimension
  and the body. The dashboard takes both off before a page is sent the frame. The hash is of the blocks, biomes and light the
  section is drawn from, and changes with `SectionMesher.VERSION`; which textures there are isn't in it, so
  the dashboard compares the `atlas` message's `url` with the copy's before it trusts it.

**Wherever visitors look (2.27.0).** A mod that says `"eyes":true` beside `"keeps"` takes, for a `keep` viewer:

- `{"type":"eyes","at":[[x,y,z],…]}` as an `m` message: the spots to look from, 16 at most, in the place's own coordinates and held to its box.
  Terrain is read around all of them, and chunks loaded, as around a camera. A visitor's own `eyes` is ignored.
- `0x03` frames at any time, not only before the last flag: what the copy has where they've come to. The dashboard sends it before the `eyes` that need it. What the mod
  has sent since then counts over what it's told.

An older mod's `keep` viewer moves with `camera` and is only told once, so the dashboard opens one for each group of visitors, and opens it again (another `o`)
when they've gone past what it was told of.

Section frames are compact (for demos from 2.23.0, for everyone from 2.25.0): see `FLAG_COMPACT` under [Items, containers, motion](#items-containers-motion-stage-4-10-november-2026).

## Rewinds (2.26.0)

A rewind is a recording of these same messages, so the page that plays one is Liveview's (public/js/dashboard/rewind.js). The recorder
(`rewind/Recording.java`) is a viewer inside the mod, with `Demo.Terrain.RECORD`: its box is around the player instead of a visitor's
place, its camera is their eyes, and what it's sent is written down.

**On the web chat socket** (src/live/link.js):

- to the mod, `{"type":"moderation","v":1,"on","before","after","max","record_max","bytes","at_once","flag":{"who","cooldown"},"tell","off":[…],"patterns":[…],"staff":[{"n","u","l"}]}`
  (staff by name, uuid or null, and level) when it connects and whenever any of it changes. The mod keeps it in `config/mcstats-moderation.json`.
- to the mod, `{"type":"rewind_record","id","player","minutes","who"}`; `minutes` 0 stops one. It answers with an `ack`, like a chat message, with an `error` if it couldn't.
- from the mod, `{"type":"moderation_info","v":1,"on","liveview","anticheats":[{"id","name"}],"recording":[{"name","until"}]}`, when any of it changes.

**Uploads**, with the mod's key like every other: `POST /api/ingest/moderation` takes events (a rewind started, a flag, a
rewind ended, and from 2.28.0 `groups`, below), `/api/ingest/rewind/part?id=&n=` one part, `/api/ingest/rewind/needs` which textures the dashboard hasn't got, and
`/api/ingest/rewind/asset?name=` one of those.

**LuckPerms groups** (2.28.0): the event that starts a rewind has `ctx.groups`, the ids of the groups the player was put in, the primary one
first. What the groups may do is an event without a rewind's id, sent 15 seconds after the start, when it changes (looked at once a minute) and again after the
web chat socket reconnects: `{"t":"groups","groups":[{"id","parents":[ids],"perms":[{"p","no":true,"in":"world=nether"}],"more"}]}`. It always has every group and
replaces the last. `no`: denied; `in`: where it counts; `more`: how many were left out (500 a group are sent, and about 150 KB in all).

**A part** is a zlib stream of at most about 900 KB, holding records one after another:

```
u8 kind, i32 milliseconds from the flag (before it: negative), u32 length, payload
```

| Kind | Payload |
| --- | --- |
| 0 | a JSON message as below (`players`, `entities`, `inventory`, `container`, `action`, `atlas`, …) |
| 1 | a [section frame](#binary-section-frame) with its body not zipped (no `FLAG_ZLIB`), since the part is |
| 2 | where everyone was in one tick (`rewind/PoseWriter.java`): place, rotation, and their pose, arm swing, health and slot in one number |

Positions are measured from the corner of a chunk section near the player. That corner's own coordinates are only in the event
that starts the rewind, and the dashboard doesn't pass them on while coordinates are hidden.

## Status

Sent to each viewer when it connects, every two seconds, and whenever its controls change:

```json
{"type":"status","viewers":1,"droppedDeltas":0,"atlasReady":true,"control":false,"controlAllowed":true,"commandsAllowed":false,
 "mspt":12.4,"skyDarken":0,"time":6000,"rain":0,"thunder":0,
 "spawn":{"dimension":"minecraft:overworld","x":0,"y":123,"z":0}}
```

`control` is whether this viewer has controls on; `controlAllowed` is whether the server allows them at all
(`liveview_control`, off on a new server from 2.36.0), and `commandsAllowed` (2.35.0) whether those include console commands (`liveview_commands`); a mod that
doesn't say takes them. `mspt` is the average tick time in milliseconds, -1 before the first sample. `spawn` is the
world spawn: with nobody online, the page starts its camera above it.

## Controls

Page → mod `{"type":"command","id":7,"command":"tp Steve 0 80 0"}` (a leading `/` is allowed; at most 1024
characters, one line) runs the command as the server console, with every permission, and is answered with
`{"type":"command_result","id":7,"ok":true,"lines":["…"]}`. `ok` is the command's own result; a parse error is
`ok:false` with Minecraft's error lines. With controls off the answer is `"locked":true` and nothing runs. With
`liveview_commands=false` (2.35.0) it's `ok:false` with a line saying so. At
most 40 commands in 10 seconds per viewer. Every command is written to the server log with the account.

Moving items in an open container is `container_move` (below), under the same rule.

## Only what's being looked at (2.25.0)

Everything below is sent for the viewer's camera, not for the whole server:

- **Players**: `players` lists everyone, and so do its changes, but only those within the terrain's distance of the camera
  (and the one whose inventory is subscribed to) are in `player_deltas` as they move. The rest are in it about once a
  second, without `look`, which comes when they're near.
- **Entities**: those within `entityRadiusBlocks` of the camera, the 400 nearest at most. With no camera, none.
- **Terrain**: around the camera only (`playerChunkRadius` in `hello` is 0). A section is sent again only when it has changed.
- **Actions**: `block_break`, `block_place`, `attack` and `item_use` only near the camera or by the player whose inventory
  is subscribed to, and at most about 12 a second. The others from everywhere.
- Page → mod `{"type":"view","world":false}`: the page is showing something other than the world (the player list, the log, the
  console, or it's in the background). No terrain, entities or particles are read for it until `"world":true` and a `camera`.
- Numbers are written to a thousandth.

## Movement first, and what a page has kept (2.27.0)

- **`player_deltas` every tick** for players near a camera (every other tick when ticks are slow), with only what changed. It and `entity_deltas`
  have `"t"`: the server's clock, in ms, when they were there. The page evens those times out (public/js/dashboard/motion.js); without them it goes by when messages come.
- **Order**: a batch goes out as soon as there are new positions and has them first. Terrain (`window`, `same` and section frames) has a queue of its own behind everything
  else, so it never holds them up.
- `hello` says `"keeps":1`. The page may then send `{"type":"cache"}`, and binary frames of what it has kept of the terrain:
  `0x04`, `u16` viewer (0 from the page: the Worker fills it in), `u8` length and the dimension's name, `i32` chunk x and z to count from, then for each section `i16` x, y and z and its `i64` hash.
  The page's section frames then carry flag 32 and the hash, as a `keep` viewer's do.
- Mod → page `{"type":"same","dimension","s":[…]}`: sections that are as the page has them, instead of sending them.
- Page → mod `{"type":"missing","dimension","s":[[cx,sy,cz],…]}`: it hasn't got those after all; they're sent.

# Messages

The rest of this file is the standalone Liveview mod's protocol notes, kept because they are still exact about
each message. "Phase 1" to "Phase 4" and "stage 2" to "stage 4" are the steps it was built in. Where they differ from the parts
above, the parts above are how it works now: since 2.25.0 terrain is sent only around cameras, and the server loads saved chunks for
a camera but never generates new ones ([Only what's being looked at](#only-whats-being-looked-at-2250)).

`hello` is the first message a viewer gets, then `players` (the full list), `entities`, `status`, and `atlas`
once the textures are ready:

```json
{"type":"hello","protocol":1,"serverTime":0,"view":{"cameraChunkRadius":8,"playerChunkRadius":0,"entityRadiusBlocks":64}}
```

## Players

Full snapshot, sent on connect and whenever the set of online uuids changes:

```json
{
  "type": "players",
  "players": [
    {
      "uuid": "00000000-0000-0000-0000-000000000000",
      "name": "Ada",
      "dimension": "minecraft:overworld",
      "x": 0.0,
      "y": 64.0,
      "z": 0.0,
      "yaw": 0.0,
      "pitch": 0.0,
      "health": 20.0,
      "maxHealth": 20.0,
      "hunger": 20,
      "saturation": 5.0,
      "gameMode": "survival",
      "selectedSlot": 0,
      "heldItem": "minecraft:air",
      "armor": ["minecraft:air", "minecraft:air", "minecraft:air", "minecraft:air"]
    }
  ]
}
```

Deltas at the player sample rate, only for uuids whose pose or stats changed:

```json
{
  "type": "player_deltas",
  "players": [
    {
      "uuid": "00000000-0000-0000-0000-000000000000",
      "x": 1.0,
      "z": 2.0,
      "yaw": 90.0
    }
  ]
}
```

Omitted fields keep their previous value. A uuid that disappeared is listed in:

```json
{"type":"player_remove","uuids":["00000000-0000-0000-0000-000000000000"]}
```

Opted-out players are absent. They are not sent as a redacted stub.

`armor` order is boots, leggings, chest, helmet. Phase 0 VERIFIED this against the 26.2 jar: `Inventory.EQUIPMENT_SLOT_MAPPING` puts `FEET` at 36, `LEGS` at 37, `CHEST` at 38, and `HEAD` at 39, so `armor[i]` is inventory slot `36 + i`.

Phase 1 may omit health, hunger, held item, and armor. The page must tolerate missing fields. Phase 2 fills them.

Phase 4 adds two optional fields to `players` and `player_deltas`:

- `skin`: path of the player's skin PNG on this server, shaped `/api/liveview/assets/<sha256>.png`. It is a 64×64 image (a legacy 64×32 skin is widened first). Omitted until the worker has fetched it, and omitted for good when the profile has no skin or the fetch failed. The page then uses the default skin from the atlas meta (`playerSkins`).
- `skinModel`: `"wide"` or `"slim"`, from the profile's `textures` metadata. Omitted when unknown.

The raw profile `textures` property is never sent.

## Inventory

Client subscribes:

```json
{"type":"subscribe_inventory","uuid":"00000000-0000-0000-0000-000000000000"}
```

```json
{"type":"unsubscribe_inventory","uuid":"00000000-0000-0000-0000-000000000000"}
```

One subscribed uuid per viewer in Phase 2. A new subscribe replaces the old one.

Server, full snapshot then diffs:

```json
{
  "type": "inventory",
  "uuid": "00000000-0000-0000-0000-000000000000",
  "slots": [
    {"slot": 0, "item": "minecraft:stone", "count": 64, "customName": "Lucky block"}
  ]
}
```

```json
{
  "type": "inventory_delta",
  "uuid": "00000000-0000-0000-0000-000000000000",
  "slots": [
    {"slot": 3, "item": "minecraft:air", "count": 0}
  ]
}
```

Slot indexes match the server inventory’s own indexes, including armor and offhand. Phase 0 read the 26.2 layout from `Inventory`: hotbar 0–8, main 9–35, boots 36, leggings 37, chest 38, helmet 39, offhand 40, body armor 41, saddle 42. The container size is 43. The ender chest follows in the same list as slots 100–126 (`Player.getEnderChestInventory()`, 27 slots), so the existing `inventory_delta` diff covers it. The page uses this table.

`customName` is omitted when the stack has no custom name. Enchantments and durability are still absent.

An opted-out or offline uuid gets:

```json
{"type":"inventory","uuid":"...","slots":[],"unavailable":true}
```

## Action feed

```json
{
  "type": "action",
  "id": 1,
  "time": 0,
  "kind": "block_break",
  "actor": "00000000-0000-0000-0000-000000000000",
  "dimension": "minecraft:overworld",
  "x": 0,
  "y": 64,
  "z": 0,
  "target": "minecraft:stone",
  "message": ""
}
```

`kind` is one of: `block_break`, `block_place`, `attack`, `item_use`, `chat`, `death`, `join`, `leave`, `dimension_change`, `system_message`.

Nullable fields are JSON `null`, not omitted, so the page can tell “no position” from “delta.” `actor` is null for `system_message`. `message` is the visible text for `chat`, `death`, and `system_message`, and an empty string otherwise.

The server assigns `id` from a monotonic counter per server start. The page dedupes on `id`.

## Entities

Phase 3. Full set when a viewer connects, then deltas.

```json
{
  "type": "entities",
  "entities": [
    {
      "id": 12,
      "uuid": "00000000-0000-0000-0000-000000000000",
      "type": "minecraft:zombie",
      "dimension": "minecraft:overworld",
      "x": 0.0,
      "y": 64.0,
      "z": 0.0,
      "yaw": 0.0,
      "pitch": 0.0,
      "health": 20.0
    }
  ]
}
```

```json
{
  "type": "entity_deltas",
  "entities": [
    {"id": 12, "x": 0.5, "z": 0.25, "yaw": 10.0}
  ],
  "removed": [9]
}
```

Players are not included. `health` is null for non-living entities. `uuid` is null when the entity has none.

Phase 4 adds `width` and `height` (the entity's bounding box in blocks) to each entry in `entities`, and to `entity_deltas` entries when they change. The page sizes the fallback textured box with them.

Interest is server-side. The client does not send an entity radius. The server uses `view.entity-radius-blocks` and the cameras it already knows.

Under load the server skips a tick of entity sampling (10 Hz becomes 5 Hz) rather than growing the queue. It sets `"throttled": true` on the next `entity_deltas`.

## Camera

Phase 4. Client to server, about 5 Hz, and immediately on dimension change:

```json
{
  "type": "camera",
  "dimension": "minecraft:overworld",
  "x": 0.0,
  "y": 80.0,
  "z": 0.0,
  "yaw": 0.0,
  "pitch": 0.0
}
```

The server clamps the position to loaded chunks inside the configured radius of this pose. It does not load chunks from disk to satisfy a camera. Unloaded sections are absent. The page keeps the last mesh it had and shows a gap.

Phase 4 server rules: `dimension` must match `namespace:path` (lowercase, at most 64 + 128 characters), `x` and `z` must be finite with magnitude at most 30,000,000, and `y` finite with magnitude at most 4096. Anything else is `bad_message` and closes the socket. Poses for the same dimension closer than 100 ms to the last accepted one are ignored. A pose in a new dimension is always accepted and resets that viewer's window. `yaw` and `pitch` are optional and unused by the server. The pose also feeds the entity interest set from the Entities section.

The window is the loaded chunk columns within `view.camera-chunk-radius` of the camera (a disc, `dx² + dz² ≤ r² + r`) and `r` sections above and below the camera's section, plus, for each visible player in that dimension, the loaded columns within `view.player-chunk-radius` of them from two sections below to one section above their feet.

Server acknowledgement when the window changes, not on every pose:

```json
{
  "type": "window",
  "dimension": "minecraft:overworld",
  "add": [{"cx": 0, "cz": 0, "sy": 4}],
  "remove": [{"cx": 1, "cz": -1, "sy": 4}]
}
```

`cx` and `cz` are chunk coordinates. `sy` is the section index (block y / 16). Each `add` is followed by one binary section frame. `remove` drops the mesh.

A section the page already has can also receive a fresh kind `1` frame with no `add` when its blocks changed. The page replaces the mesh. If a frame was dropped under backpressure, the server forgets that it sent the section and adds it again later, so an `add` for a section the page already holds is harmless.

The textures are fetched and packed when the first viewer arrives, so `atlas` can come a few seconds after `hello`. If the asset build fails (no client jar, hash mismatch, unreadable jar), the server sends this once per viewer instead of `atlas`, and no section frames follow. Players and entities keep streaming:

```json
{"type":"assets_error","message":"client jar hash mismatch for https://...: expected ..., got ..."}
```

## Atlas

Phase 4. Announced on the WebSocket, downloaded over HTTP:

```json
{
  "type": "atlas",
  "url": "/api/liveview/assets/<sha256>.png",
  "meta": "/api/liveview/assets/<sha256>.json",
  "size": 1024
}
```

The meta JSON:

```json
{
  "size": 2048,
  "textures": {
    "minecraft:block/stone": {"u": 0, "v": 0, "w": 16, "h": 16},
    "minecraft:block/lava_still": {"u": 16, "v": 0, "w": 16, "h": 16}
  },
  "animations": [
    {
      "texture": "minecraft:block/lava_still",
      "frametime": 2,
      "frames": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
      "frameCount": 20,
      "frameHeight": 16
    }
  ],
  "translucent": ["minecraft:block/water_still"],
  "entities": {"minecraft:zombie": "minecraft:entity/zombie/zombie"},
  "playerSkins": {"wide": "minecraft:entity/player/wide/steve", "slim": "minecraft:entity/player/slim/alex"}
}
```

`u`, `v`, `w`, `h` are pixels in the atlas. The browser converts to UVs. Every rect starts on a 16-pixel grid and owns the 16-pixel cells it covers, so the page can map any atlas pixel back to its rect. For an animation, `u`, `v`, `w`, `h` is frame 0 and the other frames follow below it as a vertical strip.

Phase 4 changed `frames` from a count to an array, because 26.2's `lava_still.png.mcmeta` lists an explicit frame order. `frames` is the playback order: one entry per step, each an index into the strip (an `.mcmeta` entry with its own `time` is repeated so every step lasts `frametime` ticks). `frameCount` is the number of frames in the strip and `frameHeight` the height of one. The page copies frame `frames[floor(tick / frametime) % frames.length]` over frame 0. `interpolate` is ignored.

`translucent` lists textures with partially transparent pixels, plus textures a model marks `force_translucent`. Quads using them are blended. Other quads are alpha-tested at 0.5.

`entities` maps an entity type id to the texture used for its fallback box. `playerSkins` names the default skins.

Item icons use the same atlas and the same meta. The inventory UI looks up `minecraft:item/<path>` first and `minecraft:block/<path>` second.

A new hash replaces the atlas. The page drops the old texture after the new one loads.

## Binary section frame

Phase 4 fills any UNVERIFIED width after it has seen a real section. The outer layout is fixed:

| Offset | Type | Meaning |
| --- | --- | --- |
| 0 | uint8 | kind, always `1` for a section mesh |
| 1 | uint8 | flags, bit 0 set when the payload after the dimension string is zlib-wrapped |
| 2 | int32 big-endian | chunk x |
| 6 | int32 big-endian | chunk z |
| 10 | int32 big-endian | section y |
| 14 | uint16 big-endian | dimension id length, then that many UTF-8 bytes |

After the dimension string, if flag bit 0 is set, the remainder is a zlib stream. Inflated, the mesh is:

| Offset | Type | Meaning |
| --- | --- | --- |
| 0 | uint32 big-endian | vertex count |
| 4 | vertex count times 8 floats | x, y, z, u, v, r, g, b per vertex, big-endian IEEE-754 |

Positions are in block space relative to the section origin (0..16 on each axis). `u` and `v` are atlas UVs in the 0..1 range. `r`, `g`, `b` are biome tint multipliers in 0..1. Uncolored faces use `1, 1, 1`.

Quads are four vertices. `vertex count` is a multiple of 4. An empty section is vertex count 0 and is still sent so the page can clear a hole.

Phase 4 details:

- Each quad's vertices are counter-clockwise seen from the side the face points to, so normal back-face culling applies. Triangles are (0, 1, 2) and (0, 2, 3).
- Greedy-merged quads cover several blocks with one texture. Their UVs keep counting past the tile: a quad 3 blocks wide spans 3 tile widths in `u`. Vertex 0 always sits on the tile's own (u0, v0) corner. The page wraps each fragment back into the tile: it finds the rect that owns vertex 0's UV (nudged half a pixel toward the fragment) and samples `rect.xy + mod(pixel - rect.xy, rect.wh)`. Non-greedy quads stay inside their rect, where the wrap changes nothing.
- `r`, `g`, `b` carry only the biome or block tint. The page applies its own fixed face shading.
- The blockstate string form above is confirmed for 26.2 (`BlockStateParser.serialize`).
- Phase 4 implements only kind `1`. A changed section, greedy or not, is resent as a whole kind `1`. Kind `2` is not sent.

Block deltas for a section the viewer already has use kind `2`:

| Offset | Type | Meaning |
| --- | --- | --- |
| 0 | uint8 | kind `2` |
| 1 | uint8 | flags, same compression bit |
| 2 | int32 big-endian | chunk x |
| 6 | int32 big-endian | chunk z |
| 10 | int32 big-endian | section y |
| 14 | uint16 big-endian | dimension id length, then that many UTF-8 bytes |

Inflated body: uint16 count, then that many records of uint8 x, uint8 y, uint8 z (0..15 inside the section) and a uint16 index into a string table that follows the records. Each string is a uint16 length plus UTF-8. The string is the blockstate id, shaped like `minecraft:oak_stairs[facing=east,half=bottom]`. Phase 4 confirms that form against the 26.2 jar, records the method it used in `docs/DESIGN.md`, and if no stable string exists switches this paragraph to a numeric id plus a `blockstate_map` JSON message in the same change.

Kind `2` is valid only for a section that was not greedy-meshed. If a greedy section’s faces change, the server sends a fresh kind `1`. The page replaces its mesh on kind `1`. Phase 4 states which path it implemented and does not leave both half-done.

## Ordering and backpressure

- `hello` before any other server message.
- `atlas` before any section frame. If the atlas is not ready, player messages still flow and no section frame is sent.
- Per viewer, one outbound queue. If it exceeds 256 pending messages, drop pending `player_deltas` and `entity_deltas` first, then pending kind `2` frames, and keep `hello`, `players`, `action`, and kind `1`. If kind `1` frames alone exceed the cap, drop the oldest kind `1` and resend the current window when the queue shrinks.
- The server thread never waits for this queue.
- Phase 4: the server keeps at most 48 section copies in flight and 64 kind `1` frames queued per viewer, so terrain cannot fill the 256-message queue on its own. When the queue is full, a pending delta is dropped first, then the oldest kind `1` frame (that section is re-queued and resent with a new `add`), then the oldest message.

## Page behavior that is part of the protocol

- Treat positions as absolute world coordinates in the dimension named on the message. Switching dimension clears meshes.
- Render players and entities even when no mesh exists yet (Phase 1 through Phase 3).
- Sample the atlas with nearest-neighbor filtering.
- The server ignores unknown `type` values. It drops a page that sends `protocol` other than `1`.

## Rendering additions (stage 2, 10 November 2026)

Section frames (kind 1):

- Flag bit 4 (`FLAG_LITTLE_ENDIAN_VERTICES`) means the vertex floats are little-endian, so the page views them as a `Float32Array` in place. The header and the counts stay big-endian.
- Flag bit 2 (`FLAG_LIT`) means each vertex is 10 floats, `x y z u v r g b sky block`, with sky and block light from 0 to 15 after smooth lighting. Ambient occlusion is already multiplied into `r g b`. Without the bit, vertices are 8 floats and fully lit.
- After the vertices: a big-endian `uint32` emitter count, then 4 bytes per emitter (`x y z` inside the section, then the kind). The kinds are: 1 torch, 2 soul torch, 3 fire, 4 soul fire, 5 lit campfire, 6 lava source with air above, 7 nether portal, 8 end rod, 9 lit candle, 10 lit furnace, blast furnace or smoker. These are the blocks whose particles vanilla makes only on the client; the page animates them.
- After the emitters: a big-endian `uint32` chest count, then 5 bytes per chest (`x y z` inside the section, kind, light as `sky << 4 | block`). Kind is `1 + variant * 12 + type * 4 + facing`: variant 0 chest, 1 trapped chest, 2 ender chest, 3–6 copper chest (plain, exposed, weathered, oxidized; waxed counts as unwaxed); type 0 single, 1 left half, 2 right half; facing 0 north, 1 south, 2 west, 3 east. Chests have no block model, so the page builds them from the chest model layers.
- Fluids are drawn the way `LiquidBlockRenderer` draws them: corner heights from the four surrounding columns, a flowing texture turned to the flow direction, and both windings.

Atlas meta gains `particles` (particle type → frame texture keys, from `assets/*/particles/*.json`), `babyEntities` (type → baby texture key), and `models` (the URL of the entity models file, if extraction worked).

The entity models file is `{"layers":{"<ns:id#layer>":{"tw","th","root":part}},"entities":{"<type>":{"main","baby"?,"overlays"?[]}},"player":{"wide","slim"}}`. A part is `{"pose":[x,y,z,xRot,yRot,zRot,xScale,yScale,zScale],"cubes":[[ox,oy,oz,dx,dy,dz,u,v,growX,growY,growZ,mirror,texScaleU,texScaleV,faceMask]],"children":{name:part}}`. The face mask bits are down 1, up 2, north 4, south 8, west 16, east 32.

It means the same whatever the server's version (2.26.2). Before 26.1 a mob's size, how it stands and what its baby looks like were partly in the client's drawing code; the mod puts them into the models (`OldModels.java`), as Mojang did later. `babyWearsAdult` in an entity's entry is only there for those versions: its `baby` is drawn in the adult's texture, unless `babyEntities` has one. `babyOverlays` are the baby's own `overlays` (on 26.1 and newer from 2.26.4), whose textures end in `_baby` where they have their own. Sheep's wool is the overlay `#wool`, or `#fur` before 1.21.2; a sulfur cube's overlay `#inner` is what's inside it, and its `baby` is the small one.

A tropical fish (2.26.5) is `main` or, when its `look.model` is `large`, `variants.large`, in `look.mainTint`; `look.variant` names its pattern (`kob` to `clayfish`), which is drawn on the same shape's `#pattern` layer in `look.offTint`. Salmon and pufferfish have `variants` by size too (2.26.6), and `look.model` says which: `small`, `medium` or `large`, and `small`, `medium` or `big`. One that isn't in `variants` is `main`: the medium salmon and the small pufferfish.

The rest of a mob's size and place is the page's (`actorSize` and `actorPlace` in `liveview.js`): slimes, magma cubes, sulfur cubes and phantoms by the sample's `width`, withers at twice their model, and minecarts, boats, leash knots and end crystals where their renderers put them.

Entity samples gain `baby` (boolean), `headYaw` (degrees), and `item` (the item id of a dropped item). For living mobs, `yaw` is now the body yaw (`LivingEntity.yBodyRot`).

Server → page `{"type":"particles","p":[[type,x,y,z,count,dx,dy,dz,speed,block|null,color]]}` carries the particles broadcast in one tick within 64 blocks of this viewer's camera. These messages are droppable. A `count` of 0 is one particle moving at `(dx,dy,dz)*speed`; otherwise there are `count` particles offset by gaussian `(dx,dy,dz)`, each with gaussian `speed` velocity. Type `liveview:block_break` is vanilla level event 2001, with `block` set to the broken block. Effects vanilla sends outside the particle packet are copied too: `liveview:explosion` (from `ServerLevel.explode`; `speed` is the power and `count` is 1 when blocks break), `liveview:poof` (entity event 60, a mob's death; `dx` and `dy` are its width and height) and `liveview:item_break` (entity event 3, a snowball or egg breaking; `block` is the item).

The `status` message (see Status) carries `skyDarken` (the overworld's `Level.getSkyDarken()`, 0 at noon to 11 at midnight), `time` (`Level.getOverworldClockTime()`, ticks; -1 if unknown), `rain` and `thunder` (0 to 1). The page runs the clock on between messages and draws the sun, moon phase, stars, clouds, rain and lightning from them; `skyDarken` is the fallback when `time` is missing.

### Looks (stage 3, 10 November 2026)

Entity samples and player samples carry `"look":{"light","texture"?,"model"?,"variant"?,"wool","armor":[4],"dye":[4],"main","off","cape"?}`, sent in full whenever any field changes:

- `light`: sky light × 16 + block light, at the entity's block. The page tints the model with the same lightmap as the terrain.
- `texture`: the exact texture id of a data-driven variant (wolf, cat, pig, cow, chicken, frog), already picked for baby, tame and so on.
- `model`: the variant's model type (`normal`, `cold`, `warm`), or a block display's model (below).
- `variant`: the serialized name of an enum variant (fox, rabbit, parrot, llama, axolotl, horse, mooshroom). Before 26.1 a dark brown horse is `darkbrown`, as its texture is named (2.26.3).
- `wool`: sheep wool color as 0xRRGGBB, -2 when sheared, -1 otherwise.
- `armor` and `dye`: equipment asset ids for head, chest, legs and feet (`""` for none), and the dyed color per slot (-1 when undyed).
- `main` and `off`: the held item ids. From 2.28.1 an item frame has what's in it in `main` (with `mainTint`, and `foil` 16 for a glint), how far it's
  turned in `variant` (`"0"` to `"7"`), and `foil` 512 when the frame itself isn't seen; a falling block has its block in `main`.
- A painting (2.29.0) has which it is in `texture` (`minecraft:painting/kebab`) and its size in blocks in `variant` (`"4x3"`). Its position is its middle. The page takes the picture
  from the game's own files (`/api/mc/textures/painting/`).
- `display`: on text, item and block displays (2.29.0), `{"b","d","m"}` and what each kind adds. `b`: how it turns to the viewer (0 not, 1 around its upright axis, 2 up and down,
  3 both). `d`: how many ticks a change of `m` takes. `m`: 14 numbers, translation, left rotation (xyzw), scale, right rotation (xyzw). Text has `text` (`[[text, rgb or -1, flags]]`, as
  tooltips), `w` line width, `bg` argb, `o` opacity and `f` (1 shadow, 2 seen through walls, 4 the game's own background, 8 left, 16 right). An item has `ctx`, the display context,
  and is in `main`, with `mainTint` and `foil` 16. A block display has its block in `main`, and in `model` the asset with its model, `{"q":[quads as in the items file],"c":rgb of the
  tinted faces or -1}`; without one the page draws the block's item. `light` is the display's own brightness when it has one.
- `cape`: the hashed cape asset path, for players only.

The models file adds `variants` (climate → layer, for example `cold_pig#main`), `armor` (the `#helmet`, `#chestplate`, `#leggings` and `#boots` layers per mob), and on `player`: `cape`, `wideArmor` and `slimArmor`. The atlas meta adds `equipment`, an object of the form `{asset:{kind:[[textureKey, undyedColor|null]]}}`, read from `assets/*/equipment/*.json`.

Older versions send the same (2.26.3), though they kept it differently. Before 1.21.9 there were two armor layers, `#inner_armor` and `#outer_armor`, which the mod splits into the four. 1.21.2 and 1.21.3 have the equipment files in `models/equipment`; before that there were none, so the mod makes `equipment` from `textures/models/armor/<material>_layer_1.png` and `_layer_2.png`. An entity also has `babyArmor`, the four layers fitted to its `baby` model (on 26.1 and newer from 2.26.4, where the textures for all four are the equipment's `humanoid_baby`).

### Items, containers, motion (stage 4, 10 November 2026)

- Section frame flag bit 8 (`FLAG_SHADED`): vanilla face shading and each element's `shade` flag are already in the vertex color; models with `"ambientocclusion": false` (cross plants) get flat light and no occlusion. The page must not shade again.
- Section frame flag 16 (`FLAG_COMPACT`, 2.23.0 for demos, 2.25.0 for everyone): after the vertex count the mesh is 15 bytes a vertex instead of floats, stored a byte position at a time (every vertex's byte 0, then every vertex's byte 1, …) so that it compresses well. In order: `x`, `y`, `z` as `(value + 8) * 2048`, and `u`, `v` as `value * 32768`, each a u16, high byte first; `r`, `g`, `b` times 255; sky light; block light times 16.
- Atlas meta gains `files`: `{name: url}` for `items` (resolved item models, see `ItemModels.java`), the glint textures, the default font and its glyph table, the tooltip sprites and the container screens.
- Inventory slots gain `foil`, `color` (dye or potion tint), `damage`/`maxDamage`, `tooltip` (lines of `[text, rgb|-1, flags]` exactly as `ItemStack.getTooltipLines` builds them) and `contents` (shulker box, chest item or bundle contents).
- Inventory slots gain `skull` (2.31.0): a player head's skin, the hash at the end of its textures.minecraft.net address, which the page draws from `/api/skull/<hash>`. A head with only a player's name has `skullName` instead (`/api/skin/<name>`).
- Page → server `{"type":"open_container","dimension","x","y","z"}` and `{"type":"close_container"}`; server → page `{"type":"container",...,"kind","title","rows","slots","missing"}`, resent whenever the contents change (checked every 10 ticks). `"unopened":true` (2.23.0) says it's a loot container nobody has opened, whose contents the game hasn't picked yet.
- `camera` gains `fx`, `fy` and `fz` (2.30.0): where the camera was in the message before, only when all it did since is fly, in the same dimension. The mod
  looks along that line for a nether portal or end portal block it goes into (one it starts in doesn't count) and answers
  `{"type":"portal","from":"minecraft:overworld","dimension":"minecraft:the_nether","x","y","z","yaw"?,"turn"?}`: `from` is the dimension it flew in, the rest is
  where the camera comes out. `yaw` is which way it faces then; `"turn":true` means the portal there runs the other way, so the camera turns 90° to the right. With nothing on the other side
  yet it's `{"type":"portal","from","closed":true}`; the mod never makes a portal, a platform or a chunk for this. A demo's `fx`, `fy` and `fz` are ignored.
- Server → page `{"type":"dimensions","ids":["minecraft:overworld","minecraft:spawn",…]}` (2.34.0): every dimension the server has, a plugin's or datapack's worlds too
  (300 at most), when an admin's page opens and whenever that changes. Not sent to a demo.
- Page → server `{"type":"visit","dimension","from","x","y","z"}` (2.34.0): the admin picked a dimension; `from`, `x`, `y` and `z` are where the camera is. Answered with
  `{"type":"arrive","dimension","x","y","z","yaw"?}`, where to put it: the same place 8 to 1 between the Overworld and the Nether, the platform in the End, else that world's
  spawn; when that isn't saved, the nearest chunk that is, in open space (`mc/Arrivals.java`). With nothing saved there it's `{"type":"arrive","dimension","empty":true}`. Nothing is generated.
  A new `visit` replaces one that hasn't been answered. An older mod ignores it, so a page only sends it once it has had `dimensions`.
- `action` messages for `chat` and `system_message` gain `line`: the message as the game's chat shows it (for chat, `ChatType.Bound.decorate`, so "<Name> text" with team colors; for /say and /me their own forms), as `[text, rgb|-1, flags]` segments like tooltips. Action bar (overlay) messages are no longer sent as `system_message`. Since 2.1.0.
- Page → server `{"type":"container_move","id","dimension"?,"x"?,"y"?,"z"?,"player","from","fromSlot","to","toSlot","amount","count"?,"item"?}` moves items between three sides: `c` the open container (needs the position), `p` an online player's inventory (0–8 hotbar, 9–35 main, 36–39 feet to head, 40 off hand) and `e` their ender chest (0–26). `toSlot` -1 is a shift-click, filled in the order the vanilla screen uses; `amount` 0 is the whole stack (swapping if the target holds something else), 1 one item, 2 half, 3 a plain swap (the number keys and F); `count` above 0 moves exactly that many and never swaps; `item`, when sent, must still be the item in the source slot or nothing moves. Armor slots take one matching piece, shulker boxes refuse what can't go in them, and other slots use `canPlaceItem`. The page draws a held stack on its cursor but nothing is held on the server: each move is one atomic step on the server thread, needs controls on (see Controls), and is written to the server log with the account that made it. Server → page `{"type":"container_result","id","ok","message","locked"?}`; `locked` means controls are off. Since 2.1.0 the `hello` message carries `"itemMoves":2`; the page only moves items when it sees that.
- Chunks around each viewer's camera now simulate (`FLAG_SIMULATION`), so mobs there move; mobs within 128 blocks of a camera do not despawn for lack of a nearby player while a page is open.
- `look` gains `foil` (bits: head 1, chest 2, legs 4, feet 8, main 16, off 32; on projectiles 64 is a crit arrow and 128 a dangerous wither skull, and a tipped arrow's `mainTint` is its potion color; on mobs, 256 (2.26.4) is a part the game shows only at times: a donkey's, mule's or llama's chests, a turtle's eggs, an armor stand's arms, an illager's arms when they aren't crossed, all of which the page hides without it), `mainTint`, `offTint` and `motion` `{pose, sprint, swing, swingOff, using, useOff, hurt, riding, radius?}`.
- Particles gain `liveview:potion_splash` and `liveview:instant_splash` (level events 2002 and 2007, `color` is the potion color); item particles carry the item id in `block`.
- Each viewer's camera holds a chunk ticket of the game's own `ender_pearl` type (camera radius, at most 12; 2 s timeout, refreshed twice a second), so the server loads the chunks the camera flies to. Since 2.25.0 only chunks that are already saved are loaded, never generated, and only the nearest ones tick.
