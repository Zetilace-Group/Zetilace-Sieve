"use strict";

const fs = require("node:fs");
const debug = require("debug")("node-basic");
const finalhandler = require("finalhandler");
// Phantom: `ms` is never declared in package.json; it is only hoisted from `debug`.
const ms = require("ms");
const { loadPlugin } = require("./dynamic-loader");

function main() {
  const bytes = fs.readFileSync("package.json").length;
  debug("package.json is %s", ms(bytes, { long: true }));

  const plugin = loadPlugin(process.env.SIEVE_PLUGIN);
  return { finalhandler, plugin };
}

module.exports = { main };
