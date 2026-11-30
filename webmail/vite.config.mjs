// Upstream's Vite config, with every module the first load needs in one chunk. Lambda
// serves each asset in its own environment, so a first load split into many files
// exceeds the account's concurrency limit and gets 503s.
import upstream from "./vite.config.ts";

const { manualChunks, ...output } = upstream.build.rollupOptions.output;
if (typeof manualChunks !== "function") throw new Error("vite.config.ts: no manualChunks function to keep");

upstream.build.rollupOptions.output = {
  ...output,
  codeSplitting: {
    groups: [{ name: "initial", tags: ["$initial"], priority: 1 }, { name: manualChunks }],
  },
};

export default upstream;
