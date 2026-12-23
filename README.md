# TribuNola 0.8 — synthetic edition
Local WebAudio sequencer and siren. All voices are synthesized; no samples or third-party music included. Historical song examples are excluded and the default bass melody is empty.
```powershell
go test ./...
node --test tests/*.test.js
go build -trimpath -o nola.exe .
.\nola.exe
```
Open http://127.0.0.1:8080. Go version: see go.mod. For Termux install Go and run `go build -trimpath -o nola . && ./nola` in the extracted source directory. Use SAVE/LOAD in the browser for your own songs.
Existing Linux and Android executables were inspected but excluded: they embed the old web assets. Rebuild from this synthetic edition on the target platform. ARM64 cross-build is not a substitute for testing on Termux.


Original TRIBU code: MIT, Copyright (c) 2026 TribulationInc contributors. Other rights and notices remain with their owners.
