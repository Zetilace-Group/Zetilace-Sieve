"use strict";

// Dynamic require: the target depends on an environment variable at runtime.
// Sieve must report INDETERMINATE (DYNAMIC_REQUIRE) and never guess UNUSED.
function loadPlugin(name) {
  const pluginName = name || process.env.SIEVE_PLUGIN;
  return require(pluginName);
}

module.exports = { loadPlugin };
