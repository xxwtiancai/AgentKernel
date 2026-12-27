# Third-party notices

AgentKernel uses the Go standard library. For foreground scheduling it
interfaces with the separately installed
[Ripsaw v0.5.7](https://github.com/shreeve/ripsaw/tree/c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6)
CLI and local protocol. The optional server recipe includes a source patch
derived from that revision and local Go extensions. It retrieves the exact
upstream module at build time. The portable CLI archive includes the
recipe. The native runtime additionally contains the stock Ripsaw
executable and an AgentKernel-modified server. The following upstream
notice accompanies both forms. No upstream source tree is bundled.

Executables include compiled portions of the Go standard library and
runtime. The [Go license](licenses/Go.txt) is included in both archives.

Cargo, Playwright, Chromium and the external test suites are optional local
tools or evaluation inputs. No test-runner binaries, browsers or upstream
source trees are bundled. The [adapter guide](docs/adapters.md) identifies
the upstream behavior these integrations rely on.

## Ripsaw

MIT License

Copyright (c) 2026 Steve Shreeve

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
