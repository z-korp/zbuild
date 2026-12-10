module.exports = {
  istanbulReporter: ["html", "lcov", "text-summary"],
  skipFiles: ["test"],
  // Instrumented FHE calls run several times slower: the 40 s default times out on CI runners.
  mocha: { timeout: 600000 },
};
