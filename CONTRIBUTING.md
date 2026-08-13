# Contributing

Issues and pull requests are welcome. Keep the runtime dependency-free unless a dependency provides a clear operational benefit.

Before opening a pull request:

```bash
npm test
npm run check
npm pack --dry-run
```

Changes to proxy forwarding should include an integration test that verifies the exact request and streaming response behavior.
