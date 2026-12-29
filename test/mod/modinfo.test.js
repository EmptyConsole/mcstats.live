// src/mod/modinfo.gen.js says what mod/ says (run `node scripts/mod-info.mjs` after changing the mod's versions).
import { describe, expect, it } from 'vitest';
import { MOD } from '../../src/mod/modinfo.gen.js';
import { inRange } from '../../src/mod/modupdate.js';

describe('mod info', () => {
  it('names the versions the mod is built with', () => {
    expect(MOD.jar).toBe(`mcstats-fabric-${MOD.version}+mc${MOD.minecraft_built}.jar`);
    expect(MOD.minecraft).not.toMatch(/\$\{/); // the real range, not fabric.mod.json's template
    expect(MOD.environment).toBe('server');
    expect(MOD.fabric_api.bundled).toBe(true);
    // every server uploads to the same address, so the file a new server gets has no url line, only its key
    expect(MOD.config_template).not.toMatch(/^url=/m);
    expect(MOD.default_url).toBe('https://mcstats.live/api/ingest/chat');
    expect(MOD.config_template).toMatch(/^token=$/m);
    // Liveview controls, console commands from the website and updates are opt-in, and the lines are there to change
    expect(MOD.config_template).toMatch(/^liveview_control=false$/m);
    expect(MOD.config_template).toMatch(/^liveview_commands=false$/m);
    expect(MOD.config_template).toMatch(/^auto_update=false$/m);
    // left out on purpose: owners who need it are told to add the line (mod/…/chatlog/Config.java)
    expect(MOD.config_template).not.toContain('notice_first_join_only');
  });

  it('lists a jar it serves for the default Minecraft version, and every jar names its range', () => {
    expect(MOD.downloads.map((d) => d.file)).toContain(MOD.jar);
    for (const d of MOD.downloads) {
      expect(d.file).toMatch({ paper: /^mcstats-paper-[\w.+-]+\.jar$/, forge: /^mcstats-forge-[\w.+-]+\.jar$/ }[d.edition] ?? /^mcstats-(fabric|chat)-[\w.+-]+\.jar$/); // Fabric's were mcstats-chat-… up to 2.17.0
      expect(['fabric', 'paper', 'forge']).toContain(d.edition);
      expect(d.minecraft).toBeTruthy();
      expect(d.label).toBeTruthy();
    }
  });

  // Paper and Forge: a jar for every version group it's built for (mod/paper/<mc>/, mod/forge/<mc>/), named for the
  // version it's compiled against, and that version is in the range it says it runs on.
  for (const [edition, prefix, config] of [['paper', 'mcstats-paper', 'plugins/mcstats/mcstats-chat.properties'], ['forge', 'mcstats-forge', 'config/mcstats-chat.properties']]) {
    it(`offers the ${edition} edition for every Minecraft version group it is built for`, () => {
      expect(MOD[edition].jar).toBe(`${prefix}-${MOD.version}+mc${MOD.minecraft_built}.jar`);
      expect(MOD[edition].config_file).toBe(config);
      const jars = MOD.downloads.filter((d) => d.edition === edition && d.version === MOD.version);
      expect(jars.map((d) => d.built).sort()).toEqual([...MOD[edition].minecraft].sort());
      for (const d of jars) {
        expect(d.file).toBe(`${prefix}-${MOD.version}+mc${d.built}.jar`);
        expect(inRange(d.built, d.minecraft)).toBe(true);
      }
    });
  }

  it('has a jar of each edition for every Minecraft release from 1.20.1 that the loader exists for', () => {
    const releases = ['1.20.1', '1.20.2', '1.20.3', '1.20.4', '1.20.5', '1.20.6', '1.21', '1.21.1', '1.21.2', '1.21.3', '1.21.4', '1.21.5',
      '1.21.6', '1.21.7', '1.21.8', '1.21.9', '1.21.10', '1.21.11', '26.1', '26.1.1', '26.1.2', '26.2', '26.3', '26.4', '26.4.1'];
    // releases a loader was never made for: Paper skipped 1.20.3, 1.21.2 and 26.1; Forge skipped 1.20.5 and 1.21.2
    const none = { fabric: [], paper: ['1.20.3', '1.21.2', '26.1'], forge: ['1.20.5', '1.21.2'] };
    for (const edition of ['fabric', 'paper', 'forge']) {
      const jars = MOD.downloads.filter((d) => d.edition === edition && d.version === MOD.version);
      for (const mc of releases.filter((r) => !none[edition].includes(r))) {
        expect(jars.some((d) => inRange(mc, d.minecraft)), `${edition} ${mc}`).toBe(true);
      }
    }
  });
});
