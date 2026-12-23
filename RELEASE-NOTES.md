# TribuNola 0.8-public-synthetic

Local public snapshot. No upload performed. Original code MIT; retained dependency/upstream notices take precedence for their content.

- Android/Termux and Linux runtime tests pending; original embedded binaries excluded.

Checks: node --test tests/nola-core.test.js tests/nola-fx.test.js tests/nola-njd.test.js (exit 0); go test ./... (exit 0); go build -trimpath -o nola.exe . (exit 0); rebuilt Windows server /api/health and sanitized /app.js HTTP smoke (exit 0)
