/*
 * BotArena engine — deterministic sealed-bid delivery duels.
 * No network, no wall clock, no Math.random: the same seed and the same
 * two bots always produce exactly the same duel log (and the same hash).
 *
 * Rules (first discipline: sealed-bid delivery orders)
 *  - A duel has exactly 30 delivery orders. Each order needs 1..5 capacity
 *    units and pays at most 8..28 points (its price ceiling).
 *  - Each bot starts a leg with 24 capacity units.
 *  - On every order both bots see the order size, the price ceiling and
 *    their own remaining capacity, then submit one hidden integer bid
 *    or pass (null).
 *  - A bid is valid only if it is above the bot's cost (3 points per
 *    capacity unit), not above the ceiling, and the bot has enough
 *    capacity left.
 *  - The lowest valid bid wins the order. On equal bids the fixed seat
 *    priority decides: seat A wins ties.
 *  - The winner spends the capacity and earns bid - cost.
 *  - Every order sequence is played twice with the seats swapped.
 *    The higher total score wins the duel; equal totals are a draw.
 */
(function (global) {
  "use strict";

  var ORDERS_PER_DUEL = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;

  /* ---------- deterministic randomness ---------- */

  // FNV-1a 32-bit string hash.
  function hashString(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  // mulberry32: tiny seeded PRNG, identical in every JS engine.
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rngFor(parts) {
    return mulberry32(hashString(parts.join("|")));
  }

  /* ---------- orders ---------- */

  // The 30 orders of a seed. Ceilings stay inside 8..28 and always leave
  // at least a small profitable bid above cost, so every order is biddable.
  function generateOrders(seed) {
    var rand = rngFor(["botarena", "orders", String(seed)]);
    var orders = [];
    for (var i = 0; i < ORDERS_PER_DUEL; i++) {
      var size = 1 + Math.floor(rand() * 5); // 1..5
      var cost = size * COST_PER_UNIT;
      var lo = Math.max(8, cost + 2);
      var ceiling = lo + Math.floor(rand() * (28 - lo + 1)); // lo..28
      orders.push({ index: i, size: size, ceiling: ceiling, cost: cost });
    }
    return orders;
  }

  /* ---------- bots ----------
   * A bot is a function (state) => integer bid | null (pass).
   * state = {
   *   seed, leg (1|2), seat ("A"|"B"), orderIndex, ordersLeft (incl. current),
   *   order: { size, ceiling, cost },
   *   ownCapacity, ownScore, history: [past events of this leg],
   *   rand: deterministic number in [0,1) for this bot on this order
   * }
   * Bots must be pure and deterministic: use state.rand, never Math.random.
   */

  function clampBid(state, bid) {
    if (bid === null || bid === undefined) return null;
    bid = Math.round(bid);
    if (state.ownCapacity < state.order.size) return null;
    if (bid <= state.order.cost || bid > state.order.ceiling) return null;
    return bid;
  }

  var BOTS = [
    {
      id: "sprint",
      name: "Sprint",
      tagline: "Bids cost+1 to win volume.",
      color: "#ffb020",
      versions: {
        v1: function (s) { return clampBid(s, s.order.cost + 1); },
        // v2: still hungry, but charges a little more for big orders late.
        v2: function (s) {
          var extra = s.order.size >= 4 && s.ordersLeft <= 10 ? 2 : 1;
          return clampBid(s, s.order.cost + extra);
        }
      }
    },
    {
      id: "marge",
      name: "Marge",
      tagline: "Bids for margin, passes on thin orders.",
      color: "#2dd4bf",
      versions: {
        v1: function (s) {
          var spread = s.order.ceiling - s.order.cost;
          if (spread < 5) return null;
          return clampBid(s, s.order.cost + Math.ceil(spread * 0.65));
        },
        v2: function (s) {
          var spread = s.order.ceiling - s.order.cost;
          if (spread < 6 && s.ordersLeft > 6) return null;
          return clampBid(s, s.order.cost + Math.ceil(spread * 0.78));
        }
      }
    },
    {
      id: "taktik",
      name: "Taktik",
      tagline: "Adapts to remaining capacity and orders left.",
      color: "#818cf8",
      versions: {
        v1: function (s) {
          var spread = s.order.ceiling - s.order.cost;
          var efficiency = spread / s.order.size; // profit headroom per unit
          var pressure = s.ownCapacity / Math.max(1, s.ordersLeft); // cap per order left
          if (pressure < 0.55 && efficiency < 2.2 && s.ordersLeft > 4) return null;
          var share = pressure > 1.1 ? 0.25 : pressure > 0.75 ? 0.45 : 0.65;
          if (s.ordersLeft <= 3) share = 0.15; // spend it or lose it
          return clampBid(s, s.order.cost + Math.max(1, Math.ceil(spread * share)));
        },
        v2: function (s) {
          var spread = s.order.ceiling - s.order.cost;
          var efficiency = spread / s.order.size;
          var pressure = s.ownCapacity / Math.max(1, s.ordersLeft);
          if (pressure < 0.65 && efficiency < 2.8 && s.ordersLeft > 5) return null;
          var share = pressure > 1.0 ? 0.4 : pressure > 0.7 ? 0.6 : 0.8;
          if (s.ordersLeft <= 4) share = 0.25;
          return clampBid(s, s.order.cost + Math.max(1, Math.ceil(spread * share)));
        }
      }
    },
    {
      id: "zufall",
      name: "Zufall-fix",
      tagline: "Seeded pseudo-random bids (fully deterministic).",
      color: "#f472b6",
      versions: {
        v1: function (s) {
          if (s.rand < 0.15) return null;
          var spread = s.order.ceiling - s.order.cost;
          return clampBid(s, s.order.cost + 1 + Math.floor(s.rand * spread));
        },
        v2: function (s) {
          if (s.rand < 0.08) return null;
          var spread = s.order.ceiling - s.order.cost;
          return clampBid(s, s.order.cost + 1 + Math.floor((0.35 + s.rand * 0.65) * spread));
        }
      }
    },
    {
      id: "spiegel",
      name: "Spiegel",
      tagline: "Mirrors the opponent's last winning margin, undercuts by 1.",
      color: "#38bdf8",
      versions: {
        v1: function (s) {
          var last = null;
          for (var i = s.history.length - 1; i >= 0; i--) {
            var e = s.history[i];
            var oppBid = s.seat === "A" ? e.bidB : e.bidA;
            var oppWon = (s.seat === "A" && e.winnerSeat === "B") ||
                         (s.seat === "B" && e.winnerSeat === "A");
            if (oppWon && oppBid !== null) { last = oppBid - e.cost; break; }
          }
          var margin = last === null ? 3 : Math.max(1, last - 1);
          return clampBid(s, s.order.cost + margin);
        },
        v2: function (s) {
          var last = null;
          for (var i = s.history.length - 1; i >= 0; i--) {
            var e = s.history[i];
            var oppBid = s.seat === "A" ? e.bidB : e.bidA;
            var oppWon = (s.seat === "A" && e.winnerSeat === "B") ||
                         (s.seat === "B" && e.winnerSeat === "A");
            if (oppWon && oppBid !== null) { last = oppBid - e.cost; break; }
          }
          var margin = last === null ? 4 : Math.max(2, last);
          return clampBid(s, s.order.cost + margin);
        }
      }
    },
    {
      id: "tresor",
      name: "Tresor",
      tagline: "Hoards capacity; only bids on rich orders.",
      color: "#a3e635",
      versions: {
        v1: function (s) {
          var spread = s.order.ceiling - s.order.cost;
          if (spread / s.order.size < 3 && s.ordersLeft > 5) return null;
          return clampBid(s, s.order.cost + Math.ceil(s.order.size * 1.5));
        },
        v2: function (s) {
          var spread = s.order.ceiling - s.order.cost;
          if (spread / s.order.size < 2.5 && s.ordersLeft > 6) return null;
          return clampBid(s, s.order.cost + Math.ceil(s.order.size * 2.2));
        }
      }
    }
  ];

  function botById(id) {
    for (var i = 0; i < BOTS.length; i++) if (BOTS[i].id === id) return BOTS[i];
    return null;
  }

  // Resolve "sprint", "sprint@v2" or {id, version} to a bot function.
  function resolveBot(spec) {
    var id = typeof spec === "string" ? spec.split("@")[0] : spec.id;
    var version = typeof spec === "string"
      ? (spec.split("@")[1] || "v1")
      : (spec.version || "v1");
    var bot = botById(id);
    if (!bot) throw new Error("unknown bot: " + id);
    if (!bot.versions[version]) throw new Error("unknown version " + version + " for " + id);
    return { id: id, version: version, name: bot.name, color: bot.color, fn: bot.versions[version] };
  }

  /* ---------- duel ---------- */

  function validBid(bid, order, capacity) {
    return Number.isInteger(bid) && bid > order.cost &&
           bid <= order.ceiling && capacity >= order.size;
  }

  function explain(event) {
    var a = event.bidA, b = event.bidB;
    if (event.winnerSeat === null) {
      if (a === null && b === null) return "Both bots passed — order unfilled.";
      return "No valid bid — order unfilled.";
    }
    var winBid = event.winnerSeat === "A" ? a : b;
    var loseBid = event.winnerSeat === "A" ? b : a;
    if (loseBid === null) return "Only seat " + event.winnerSeat + " bid (" + winBid + ") — wins unopposed.";
    if (winBid === loseBid) {
      return "Equal bids (" + winBid + ") — seat A wins ties by fixed seat priority.";
    }
    return "Seat " + event.winnerSeat + " bid lower (" + winBid + " < " + loseBid + ") — lowest valid bid wins.";
  }

  function playLeg(seed, orders, seatA, seatB, legNumber) {
    var cap = { A: START_CAPACITY, B: START_CAPACITY };
    var score = { A: 0, B: 0 };
    var events = [];
    for (var i = 0; i < orders.length; i++) {
      var order = orders[i];
      var bids = {};
      [["A", seatA], ["B", seatB]].forEach(function (pair) {
        var seat = pair[0], bot = pair[1];
        var rand = rngFor(["botarena", "rand", String(seed), legNumber, i, seat, bot.id])();
        var state = {
          seed: seed, leg: legNumber, seat: seat,
          orderIndex: i, ordersLeft: orders.length - i,
          order: { size: order.size, ceiling: order.ceiling, cost: order.cost },
          ownCapacity: cap[seat], ownScore: score[seat],
          history: events.slice(), rand: rand
        };
        var raw = bot.fn(state);
        bids[seat] = validBid(raw, order, cap[seat]) ? raw : null;
      });
      var winnerSeat = null;
      if (bids.A !== null && bids.B !== null) winnerSeat = bids.A <= bids.B ? "A" : "B";
      else if (bids.A !== null) winnerSeat = "A";
      else if (bids.B !== null) winnerSeat = "B";

      var profit = 0;
      if (winnerSeat !== null) {
        profit = bids[winnerSeat] - order.cost;
        cap[winnerSeat] -= order.size;
        score[winnerSeat] += profit;
      }
      var event = {
        leg: legNumber, orderIndex: i,
        size: order.size, ceiling: order.ceiling, cost: order.cost,
        bidA: bids.A, bidB: bids.B, winnerSeat: winnerSeat,
        winnerBot: winnerSeat === "A" ? seatA.id : winnerSeat === "B" ? seatB.id : null,
        profit: profit,
        capacityAfter: { A: cap.A, B: cap.B },
        scoreAfter: { A: score.A, B: score.B }
      };
      event.reason = explain(event);
      events.push(event);
    }
    return {
      leg: legNumber,
      seatA: seatA.id + "@" + seatA.version,
      seatB: seatB.id + "@" + seatB.version,
      events: events,
      scoreA: score.A, scoreB: score.B,
      capacityLeftA: cap.A, capacityLeftB: cap.B
    };
  }

  // Short stable hash of the canonical duel log (cyrb53, 12 hex chars).
  function logHash(log) {
    var canonical = JSON.stringify({
      seed: log.seed, botA: log.botA, botB: log.botB,
      orders: log.orders, legs: log.legs.map(function (l) {
        return l.events.map(function (e) {
          return [e.bidA, e.bidB, e.winnerSeat, e.profit];
        });
      }),
      totals: log.totals
    });
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < canonical.length; i++) {
      var ch = canonical.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    var hex = (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
    return hex.slice(0, 12);
  }

  // A full duel: same 30 orders twice, seats swapped in leg 2.
  var SEED_LIMIT = 1000000000;
  function clampSeed(seed) {
    seed = Math.trunc(Number(seed));
    if (!Number.isFinite(seed)) return 0;
    return Math.max(-SEED_LIMIT, Math.min(SEED_LIMIT, seed));
  }

  function runDuel(seed, specA, specB) {
    seed = clampSeed(seed);
    var a = resolveBot(specA), b = resolveBot(specB);
    var orders = generateOrders(seed);
    var leg1 = playLeg(seed, orders, a, b, 1);
    var leg2 = playLeg(seed, orders, b, a, 2); // seats swapped
    // Totals are per bot, across both legs.
    var totalA = leg1.scoreA + leg2.scoreB;
    var totalB = leg1.scoreB + leg2.scoreA;
    var log = {
      schema: "botarena/duel-log/v1",
      seed: seed,
      botA: a.id + "@" + a.version,
      botB: b.id + "@" + b.version,
      orders: orders,
      legs: [leg1, leg2],
      totals: { A: totalA, B: totalB },
      winner: totalA > totalB ? "A" : totalB > totalA ? "B" : "draw"
    };
    log.hash = logHash(log);
    return log;
  }

  /* ---------- leaderboard & version comparison ---------- */

  // Round-robin: every pair, both seat orders, over the given seeds.
  function leaderboard(seeds) {
    /* Cap the seed list: round-robin cost grows linearly per seed, so an
       unbounded pasted list would freeze the page. */
    seeds = seeds && seeds.length ? seeds.slice(0, 20).map(clampSeed) : [42];
    var table = {};
    BOTS.forEach(function (bot) {
      table[bot.id] = { id: bot.id, name: bot.name, color: bot.color,
        played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreSum: 0 };
    });
    for (var i = 0; i < BOTS.length; i++) {
      for (var j = i + 1; j < BOTS.length; j++) {
        var x = BOTS[i].id, y = BOTS[j].id;
        seeds.forEach(function (seed) {
          [[x, y], [y, x]].forEach(function (pair) { // both seat orders
            var log = runDuel(seed, pair[0], pair[1]);
            var first = table[pair[0]], second = table[pair[1]];
            first.played++; second.played++;
            first.scoreSum += log.totals.A; second.scoreSum += log.totals.B;
            if (log.winner === "draw") {
              first.draws++; second.draws++; first.points += 1; second.points += 1;
            } else if (log.winner === "A") {
              first.wins++; second.losses++; first.points += 3;
            } else {
              second.wins++; first.losses++; second.points += 3;
            }
          });
        });
      }
    }
    return Object.values(table).map(function (row) {
      row.avgScore = row.played ? row.scoreSum / row.played : 0;
      return row;
    }).sort(function (p, q) {
      return q.points - p.points || q.avgScore - p.avgScore || p.name.localeCompare(q.name);
    });
  }

  function focalView(event, focalSeat) {
    return {
      bid: focalSeat === "A" ? event.bidA : event.bidB,
      oppBid: focalSeat === "A" ? event.bidB : event.bidA,
      won: event.winnerSeat === focalSeat,
      profit: event.winnerSeat === focalSeat ? event.profit : 0
    };
  }

  // Version X vs version Y of one bot, against the same opponents on the
  // same seeds. Lists every order whose outcome changed between versions.
  function compareVersions(baseId, versionX, versionY, opponentIds, seeds) {
    seeds = (seeds && seeds.length ? seeds : [42]).slice(0, 20).map(clampSeed);
    var rows = [], changed = [];
    var totalX = 0, totalY = 0, winsX = 0, winsY = 0, duels = 0;
    opponentIds.forEach(function (opp) {
      seeds.forEach(function (seed) {
        var logX = runDuel(seed, baseId + "@" + versionX, opp);
        var logY = runDuel(seed, baseId + "@" + versionY, opp);
        duels++;
        totalX += logX.totals.A; totalY += logY.totals.A;
        if (logX.winner === "A") winsX++;
        if (logY.winner === "A") winsY++;
        rows.push({
          opponent: opp, seed: seed,
          scoreX: logX.totals.A, oppX: logX.totals.B, hashX: logX.hash,
          scoreY: logY.totals.A, oppY: logY.totals.B, hashY: logY.hash,
          diff: logY.totals.A - logX.totals.A
        });
        for (var leg = 0; leg < 2; leg++) {
          for (var k = 0; k < ORDERS_PER_DUEL; k++) {
            var ex = logX.legs[leg].events[k], ey = logY.legs[leg].events[k];
            // The compared bot sits in seat A in leg 1, seat B in leg 2.
            var focalSeat = leg === 0 ? "A" : "B";
            var fx = focalView(ex, focalSeat), fy = focalView(ey, focalSeat);
            if (fx.won !== fy.won || fx.profit !== fy.profit) { // result changed, not just the bid
              changed.push({
                opponent: opp, seed: seed, leg: leg + 1, orderIndex: k,
                size: ex.size, ceiling: ex.ceiling,
                bidX: fx.bid, bidY: fy.bid, oppBidX: fx.oppBid, oppBidY: fy.oppBid,
                wonX: fx.won, wonY: fy.won,
                profitX: fx.profit, profitY: fy.profit
              });
            }
          }
        }
      });
    });
    return {
      base: baseId, versionX: versionX, versionY: versionY,
      opponents: opponentIds, seeds: seeds, rows: rows, changed: changed,
      totalX: totalX, totalY: totalY, diff: totalY - totalX,
      winsX: winsX, winsY: winsY, duels: duels
    };
  }

  var api = {
    ORDERS_PER_DUEL: ORDERS_PER_DUEL,
    START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    BOTS: BOTS, botById: botById, resolveBot: resolveBot,
    generateOrders: generateOrders, runDuel: runDuel, clampSeed: clampSeed,
    leaderboard: leaderboard, compareVersions: compareVersions,
    logHash: logHash, explain: explain, validBid: validBid
  };

  global.BotArena = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
