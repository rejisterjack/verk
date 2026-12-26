module.exports = {
  ci: {
    collect: {
      url: [
        "http://127.0.0.1:23819/login",
        "http://127.0.0.1:23819/register",
      ],
      numberOfRuns: 1,
      startServerCommand: "bunx vite preview --host 127.0.0.1 --port 23819 --strictPort",
      startServerReadyPattern: "Local:",
      startServerReadyTimeout: 120000,
      settings: {
        chromeFlags: "--headless --no-sandbox",
        onlyCategories: ["accessibility", "best-practices"],
      },
    },
    assert: {
      assertions: {
        "categories:accessibility": ["error", { minScore: 0.9 }],
        "categories:best-practices": ["warn", { minScore: 0.9 }],
      },
    },
    upload: {
      target: "filesystem",
      outputDir: "./lighthouse-report",
    },
  },
};
