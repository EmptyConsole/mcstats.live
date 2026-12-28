# What the mod costs a server

A Paper server with and without mcstats, at 5, 20, 50 and 100 players. Measured on 2026-12-25 with mod **2.29.0** on Paper 26.2.

**In short:** with up to 100 players, mcstats took about 0.04 to 0.1 ms of each 50 ms tick, around 25 MB of memory and up to 5 KB/s of upload.
While an admin watches Liveview it's about 0.5 ms a tick and 70 to 100 KB/s.

## Everyday use

Everything on as it comes, nobody watching Liveview. Each number is the average of three runs.

| Players | mcstats, per tick | Share of a 50 ms tick | Upload | Upload in a month\* |
|---:|---:|---:|---:|---:|
| 5 | 0.05 ms | 0.1% | 0.3 KB/s | 0.8 GB |
| 20 | 0.04 ms | 0.1% | 1.0 KB/s | 2.5 GB |
| 50 | 0.08 ms | 0.2% | 2.4 KB/s | 6.2 GB |
| 100 | 0.10 ms | 0.2% | 4.6 KB/s | 12 GB |

\* If that many players were on day and night for 30 days. The upload was 0.7% of what the game itself sent its players at 5 players, and 0.15% at 100.

The runs differ: at 100 players the three gave 0.08, 0.09 and 0.14 ms. Read 5 and 20 players as the same.
Outside the tick, mcstats's own threads used about a thousandth of a CPU core.

## The whole server, with and without

| Players | Tick time without | with | CPU cores without | with | Heap without | with |
|---:|---:|---:|---:|---:|---:|---:|
| 5 | 11.3 ms | 11.0 ms | 0.30 | 0.31 | 581 MB | 597 MB |
| 20 | 17.0 ms | 17.1 ms | 0.43 | 0.44 | 683 MB | 706 MB |
| 50 | 25.5 ms | 24.2 ms | 0.78 | 0.78 | 838 MB | 855 MB |
| 100 | 36.0 ms | 35.5 ms | 1.04 | 1.06 | 1,066 MB | 1,069 MB |

- **Tick time and CPU:** no difference that can be told from chance. mcstats doesn't make a server faster; where "with" is lower, that's how much
  one run differs from the next (at 100 players, 33 to 41 ms without the mod). That's why the first table measures the mod by itself.
- **Memory:** 16 to 23 MB more heap at 5 to 50 players. At 100 the runs differ by more than that, so the 3 MB there says little. Its
  code takes another 8 to 9 MB outside the heap (metaspace).

## While someone watches Liveview

One admin, with the camera moving around one player.

| Players | mcstats, per tick | Share of a 50 ms tick | Upload |
|---:|---:|---:|---:|
| 20 | 0.48 ms | 1.0% | 69 KB/s |
| 100 | 0.51 ms | 1.0% | 101 KB/s |

It's only while a page has Liveview open, and depends more on what's near the camera than on how many players are on.

## How it was measured

- **Computer:** a MacBook with an Apple M3 (8 cores, 8 GB), macOS, Java 25, 2 GB of heap. It was in ordinary use, with other programs open.
  A typical host's CPU is slower, so expect more milliseconds there, for the game and for mcstats alike.
- **Players:** bots with real connections to the server, spread over about 600 × 600 blocks of a normal world, wearing armor, among the usual mobs.
  Two in three walk in circles; all look around, change what they hold every 8 seconds and chat every 2 minutes. Changing items that often sends
  more gear reports than most players would.
- **Runs:** six (with, without, without, with, with, without), each from a copy of the same world. After a minute's warm-up with 50 players, each
  number of players got 20 seconds to settle and 60 seconds of measuring.
- **mcstats per tick:** the game's thread was sampled about every 2 ms with Java Flight Recorder. The share of samples inside mcstats's code, times the CPU time
  that thread used per tick.
- **Tick time:** what Paper's `/mspt` says for the last minute. **CPU:** the whole process's. **Heap:** what's in use straight after a full garbage collection.
- **Upload:** every byte the mod sent, headers included, to a stand-in for mcstats.live on the same computer. That was plain HTTP; encryption adds a little.

## What it doesn't cover

- Fabric and Forge, other Minecraft versions, and mods after 2.29.0.
- The first start, when the mod downloads and packs the game's textures. (It packs them again at each start: about 2 seconds, on another thread.)
- A rewind being recorded: [mod/README.md → Moderation](../mod/README.md#moderation-2260) has measurements of that. Keeping the last 5 seconds ready for one is
  on by default, and is in every number here.
- Players exploring, building and fighting, several people watching Liveview at once, resource packs with custom items, and RPG plugins.

## Running it yourself

`scripts/dev/bench-mod.mjs` does all of it in about an hour, and says how at its top. It never sends anything to mcstats.live. Every
number behind these tables, run by run, is in [benchmarks/2.29.0.json](benchmarks/2.29.0.json).

```
JAVA_HOME=<a JDK 25> node scripts/dev/bench-mod.mjs --dir <an empty folder outside the repo> --jar public/downloads/<a Paper jar for 26.2>
```
