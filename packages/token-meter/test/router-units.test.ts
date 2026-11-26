// PA1-2 (cost, session units), PA1-3 (tasks): the units the router sections aggregate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { costOf } from "../core/analyse/router-units.ts";
import { type Plans } from "../core/plans.ts";
import { T0, turn } from "./world.ts";

const H = 3_600_000;
const plans: Plans = { loc: { billing: "local", windows: [], rate: { amount: 2, currency: "EUR", per: "hour" } }, free: { billing: "local", windows: [] } };
const rates = { "EUR/USD": 1.5 };
const cloud = (usd: number) => turn("s", T0, { costUsd: usd });
const local = (ms: number | undefined, provider = "loc") => turn("s", T0, { provider, model: "q", costUsd: 0, ...(ms === undefined ? {} : { durationMs: ms }) });

test("cost: usd is the api part, local hours convert with currency.rates; exact", () => {
  const c = costOf([cloud(1), cloud(0.5), local(H), local(H / 2)], plans, rates);
  assert.equal(c.usd, 1.5);
  assert.equal(c.localH, 1.5);
  assert.equal(c.cost, 1.5 + 1.5 * 2 * 1.5);
  assert.deepEqual([c.localConverted, c.untimedLocal, c.exact], [true, 0, true]);
});

test("cost: a local provider without a rate, or a currency without a rate to USD, is not converted: cost = usd, inexact", () => {
  const noRate = costOf([cloud(1), local(H, "free")], plans, rates);
  assert.deepEqual([noRate.cost, noRate.localConverted, noRate.exact], [1, false, false]);
  const noFx = costOf([cloud(1), local(H)], plans, {});
  assert.deepEqual([noFx.cost, noFx.localConverted, noFx.exact], [1, false, false]);
});

test("cost: a local request without durationMs is counted untimed, adds 0 h and makes the cost inexact", () => {
  const c = costOf([local(undefined), local(H)], plans, rates);
  assert.equal(c.untimedLocal, 1);
  assert.equal(c.localH, 1);
  assert.equal(c.localConverted, true);
  assert.equal(c.exact, false);
});

test("cost: errors, aborted and warming lines are no requests", () => {
  const c = costOf([cloud(1), { ...cloud(5), status: "error" }, { ...cloud(7), kind: "warming" }, { ...local(H), status: "error" }], plans, rates);
  assert.equal(c.usd, 1);
  assert.equal(c.localH, 0);
});

test("cost: no lines is exact and 0", () => {
  const c = costOf([], plans, rates);
  assert.deepEqual([c.cost, c.exact], [0, true]);
});
