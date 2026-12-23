// What the viewer asked for: nothing changes without OK, Up is the higher channel, every
// episode and film resumes where it was left, and can be started over.
import { signedIn, sleep } from "../lib.mjs";

const route = (app) => app.eval("window.__router.current()");
const title = (app, sel) => app.text(sel);
const click = (app, expr) => app.eval(`(function(){var n=${expr};if(!n)return false;n.click();return true})()`);
const card = (name) => `[...document.querySelectorAll('.card,.episode-row')].find(x=>x.textContent.includes(${JSON.stringify(name)}))`;
const rail = (r) => `document.querySelector('.rail-item[data-route="${r}"]')`;
const saved = (position, extra) => ({ position, duration: 2400, updatedAt: Date.now(), ...extra });
const movie = { "movie:20001": saved(600, { kind: "movie", id: "20001", name: "Seduced by His Lies (2026)", ext: "mkv" }) };
const position = (app) => app.eval("(function(){var v=document.querySelector('.player-video');return v?v.currentTime:-1})()");

async function openMovies(app) {
  await click(app, rail("movies"));
  await app.tick(2000);
}

export default [
  {
    name: "R01 Right from a menu item never changes screen",
    async run({ open, expect }) {
      let app = await open();
      await app.eval(`(function(){var n=${rail("home")};n.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:40,clientY:300}))})()`);
      await app.tick(1600);
      await app.keys(["down"]);
      await app.key("right", 1500);
      expect.eq(await route(app), "home", "route after Right");
    },
  },
  {
    name: "R02 moving over categories changes nothing until OK",
    async run({ open, expect }) {
      for (let section of ["live", "movies", "series"]) {
        let app = await open();
        await click(app, rail(section));
        await app.tick(2500);
        await app.eval("document.querySelector('.category-button').dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:300,clientY:300}))");
        await app.tick(1600);
        let before = await title(app, ".channel-pane .pane-title");
        await app.keys(["down", "down"], 600);
        expect.eq(await title(app, ".channel-pane .pane-title"), before, section + ": list unchanged by focus");
        await app.key("ok", 1500);
        let after = await title(app, ".channel-pane .pane-title");
        expect(after !== before, section + ": OK opens the category, still " + after);
        await app.close();
      }
    },
  },
  {
    name: "R03 live: Up and Channel+ go to the next channel number, Down to the previous",
    async run({ open, expect }) {
      let app = await open();
      await click(app, rail("live"));
      await app.tick(2500);
      await click(app, "document.querySelector('.channel-row')");
      await app.tick(1000);
      await click(app, "document.querySelector('.channel-row')");
      await app.tick(5000);
      expect.eq(await route(app), "player", "playing");
      let first = await title(app, ".osd-title");
      let number = () => app.eval("(JSON.parse(localStorage.getItem('iptv:history'))||[])[0].number");
      let a = await number();
      for (let [key, step] of [["up", 1], ["chup", 1], ["down", -1], ["chdown", -1]]) {
        let was = await number();
        await app.key(key, 6000);
        expect.eq(await number(), was + step, key + " channel number");
      }
      expect.eq(await number(), a, "back on " + first);
    },
  },
  {
    name: "R04 an episode keeps its place after another episode of the series is watched",
    async run({ open, expect, server }) {
      let ep = (n) => saved(300 + n, { kind: "episode", id: String(40110 + n), name: "E" + n, seriesId: "30001", season: 1, episodeNumber: n + 1 });
      let app = await open({
        storage: signedIn(server, { "iptv:resume": { "episode:40110": ep(0), "episode:40111": ep(1) } }),
      });
      await app.tick(500);
      await click(app, rail("continue"));
      await app.tick(1500);
      expect.eq(await app.eval("document.querySelectorAll('.card').length"), 1, "one card per series");
      await click(app, "document.querySelector('.card')");
      await app.tick(20000, 250);
      let map = await app.storage("iptv:resume");
      expect(map["episode:40110"] && map["episode:40111"], "both places kept: " + Object.keys(map));
    },
  },
  {
    name: "R05 a film: page offers Resume and Start from beginning, both do what they say",
    async run({ open, expect, server }) {
      let app = await open({ storage: signedIn(server, { "iptv:resume": movie }) });
      for (let [button, check] of [[".details-play", (p) => p >= 590], [".details-restart", (p) => p >= 0 && p < 60]]) {
        await app.setStorage("iptv:resume", movie);
        await openMovies(app);
        expect(await click(app, card("Seduced by His Lies (2026)")), "film card");
        await app.tick(2000);
        expect.eq(await route(app), "details", "details page");
        expect(await click(app, `document.querySelector('${button}:not([hidden])')`), button + " shown");
        await app.tick(9000);
        let p = await position(app);
        expect(check(p), button + " plays from " + p);
        await app.key("stop", 1500);
      }
    },
  },
  {
    name: "R06 the player's Start from beginning button goes to 0:00",
    async run({ open, expect, server }) {
      let app = await open({ storage: signedIn(server, { "iptv:resume": movie }) });
      await click(app, rail("continue"));
      await app.tick(1500);
      await click(app, "document.querySelector('.card')");
      await app.tick(9000);
      expect((await position(app)) >= 590, "resumed first");
      expect(await click(app, "[...document.querySelectorAll('.osd-button')].find(x=>x.textContent.includes('Start from beginning'))"), "button");
      await app.tick(3000);
      let p = await position(app);
      expect(p >= 0 && p < 30, "position after start over: " + p);
    },
  },
  {
    name: "R90 settings: Refresh playlist now drops the cached lists; the app opens with fresh lists unless that is turned off",
    async run({ open, server, expect }) {
      let cached = (app) => app.eval("Object.keys(localStorage).filter(function(k){return k.indexOf('iptv:cache:zz')===0}).length");
      let stamp = { "iptv:lastRefresh": String(Date.now()), "iptv:cache:zz1": JSON.stringify({ value: [1], expires: Date.now() + 1e7 }) };
      // On (the default): a start-up refresh even though the last one was a moment ago.
      let app = await open({ storage: signedIn(server, stamp) });
      await app.tick(1500);
      expect.eq(await cached(app), 0, "cached lists dropped at start-up");
      await app.close();
      // Off: the one-day rule applies, so a recent copy is kept.
      app = await open({ storage: signedIn(server, { ...stamp, "iptv:settings": { refreshOnStart: false, heroTeaser: false } }) });
      await app.tick(1500);
      expect.eq(await cached(app), 1, "recent cache kept when refresh-on-start is off");
      // The button: clears the cache and reloads.
      await click(app, rail("settings"));
      await app.tick(1500);
      let ok = await app.eval("(function(){var r=[].slice.call(document.querySelectorAll('.settings-row')).filter(function(x){return x.__key==='refreshPlaylist'})[0];if(!r)return -1;r.click();return Object.keys(localStorage).filter(function(k){return k.indexOf('iptv:cache:zz')===0}).length})()");
      expect.eq(ok, 0, "Refresh playlist now cleared the cache (the row exists and ran)");
    },
  },
];
