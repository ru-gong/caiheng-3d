#!/bin/zsh
set -eu
cd -- "${0:A:h}"
if [[ -x ./launcher/viewer && -x ./native/macos/chstep && -x ./native/macos/chverify ]]; then
  exec ./launcher/viewer "$@"
fi
print -r -- '尚未构建本机引擎，正在启动静态模式。完整功能请参阅 native/BUILD.md。'
exec python3 ./launcher/serve.py "$@"
