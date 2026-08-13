# Security

cc-context handles request bodies that may contain source code, prompts, file paths, and tool results.

- Proxy and dashboard listeners bind to loopback by default.
- Authentication and other request headers are forwarded but never stored.
- Captures stay in memory unless `--save` or a dashboard export is used.
- Exported reports should be treated as sensitive and reviewed before sharing.

Please report vulnerabilities privately through GitHub's security advisory flow for this repository.
