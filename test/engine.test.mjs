import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const BA = createRequire(import.meta.url)("../game/engine.js");

test("orders: exactly 30, size 1..5, ceiling 8..28, cost 3/unit", () => {
  for (const seed of [0, 1, 42, 2026, -7]) {
    const orders = BA.generateOrders(seed);
    assert.equal(orders.length, 30);
    for (const o of orders) {
      assert.ok(o.size >= 1 && o.size <= 5, `size ${o.size}`);
      assert.ok(o.ceiling >= 8 && o.ceiling <= 28, `ceiling ${o.ceiling}`);
      assert.equal(o.cost, o.size * 3);
      assert.ok(o.ceiling > o.cost, "a profitable valid bid exists");
    }
  }
});

test("determinism: same seed + bots => identical log and hash", () => {
  const a = BA.runDuel(42, "sprint", "taktik");
  const b = BA.runDuel(42, "sprint", "taktik");
  assert.deepEqual(a, b);
  assert.match(a.hash, /^[0-9a-f]{12}$/);
  assert.equal(BA.logHash(a), a.hash);
  assert.notEqual(BA.runDuel(43, "sprint", "taktik").hash, a.hash);
});

test("duel shape: two legs, seats swapped, totals and winner agree", () => {
  const log = BA.runDuel(42, "marge", "zufall");
  assert.equal(log.legs.length, 2);
  assert.equal(log.legs[0].seatA, "marge@v1");
  assert.equal(log.legs[0].seatB, "zufall@v1");
  assert.equal(log.legs[1].seatA, "zufall@v1");
  assert.equal(log.legs[1].seatB, "marge@v1");
  for (const leg of log.legs) assert.equal(leg.events.length, 30);
  assert.equal(log.totals.A, log.legs[0].scoreA + log.legs[1].scoreB);
  assert.equal(log.totals.B, log.legs[0].scoreB + log.legs[1].scoreA);
  const expected = log.totals.A > log.totals.B ? "A"
    : log.totals.B > log.totals.A ? "B" : "draw";
  assert.equal(log.winner, expected);
});

test("every event obeys the bidding rules", () => {
  for (const seed of [3, 42, 99]) {
    const log = BA.runDuel(seed, "spiegel", "tresor");
    for (const leg of log.legs) {
      let capA = 24, capB = 24;
      for (const e of leg.events) {
        for (const [bid, cap] of [[e.bidA, capA], [e.bidB, capB]]) {
          if (bid !== null) {
            assert.ok(Number.isInteger(bid));
            assert.ok(bid > e.cost && bid <= e.ceiling, `bid ${bid}`);
            assert.ok(cap >= e.size, "winner had capacity");
          }
        }
        if (e.bidA !== null && e.bidB !== null) {
          assert.equal(e.winnerSeat, e.bidA <= e.bidB ? "A" : "B",
            "lowest bid wins, seat A wins ties");
        }
        if (e.winnerSeat === "A") { capA -= e.size; assert.equal(e.profit, e.bidA - e.cost); }
        if (e.winnerSeat === "B") { capB -= e.size; assert.equal(e.profit, e.bidB - e.cost); }
        if (e.winnerSeat === null) assert.equal(e.profit, 0);
        assert.equal(e.capacityAfter.A, capA);
        assert.equal(e.capacityAfter.B, capB);
        assert.ok(capA >= 0 && capB >= 0);
        assert.ok(typeof e.reason === "string" && e.reason.length > 0);
      }
    }
  }
});

test("at least four deterministic built-in bots, each with v1 and v2", () => {
  assert.ok(BA.BOTS.length >= 4);
  const ids = BA.BOTS.map((b) => b.id);
  for (const id of ["sprint", "marge", "taktik", "zufall"]) assert.ok(ids.includes(id));
  for (const bot of BA.BOTS) {
    assert.equal(typeof bot.versions.v1, "function");
    assert.equal(typeof bot.versions.v2, "function");
    // Self-duel is deterministic too (seeded Zufall-fix included).
    assert.equal(BA.runDuel(7, bot.id, bot.id).hash, BA.runDuel(7, bot.id, bot.id).hash);
  }
});

test("leaderboard: round-robin, 3/1/0 points, average score", () => {
  const rows = BA.leaderboard([11, 42]);
  assert.equal(rows.length, BA.BOTS.length);
  for (const r of rows) {
    // (bots-1) opponents x 2 seat orders x 2 seeds
    assert.equal(r.played, (BA.BOTS.length - 1) * 2 * 2);
    assert.equal(r.wins + r.draws + r.losses, r.played);
    assert.equal(r.points, r.wins * 3 + r.draws);
    assert.ok(r.avgScore > 0);
  }
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i - 1].points >= rows[i].points, "sorted by points");
  }
});

test("version comparison: same opponents, same seeds, changed orders listed", () => {
  const cmp = BA.compareVersions("taktik", "v1", "v2",
    ["sprint", "marge", "zufall"], [42, 7, 99]);
  assert.equal(cmp.duels, 9);
  assert.equal(cmp.rows.length, 9);
  assert.equal(cmp.diff, cmp.totalY - cmp.totalX);
  for (const row of cmp.rows) {
    // Identical tasks: rebuilding either version reproduces the row exactly.
    assert.equal(BA.runDuel(row.seed, "taktik@v1", row.opponent).hash, row.hashX);
    assert.equal(BA.runDuel(row.seed, "taktik@v2", row.opponent).hash, row.hashY);
  }
  for (const c of cmp.changed) {
    assert.ok(c.bidX !== c.bidY || c.wonX !== c.wonY || c.profitX !== c.profitY);
  }
});

test("export/import round-trip: JSON log verifies against its hash", () => {
  const log = BA.runDuel(42, "sprint", "taktik");
  const parsed = JSON.parse(JSON.stringify(log));
  assert.equal(parsed.schema, "botarena/duel-log/v1");
  assert.equal(BA.logHash(parsed), parsed.hash);
  assert.equal(BA.runDuel(parsed.seed, parsed.botA, parsed.botB).hash, parsed.hash);
});
