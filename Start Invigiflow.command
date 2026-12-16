#!/bin/zsh
cd "${0:A:h}" || exit 1
if [[ "$(uname -m)" == "arm64" && -x ./runtime/bin/node ]]; then
    runtime=./runtime/bin/node
elif command -v node >/dev/null; then
    runtime="$(command -v node)"
else
    echo "This package includes Node.js for Apple Silicon. For other Macs, install Node.js 20 or newer."
    read -r "?Press Return to close."
    exit 1
fi
"$runtime" backend/server.js --open || {
    echo "Check the message above."
    read -r "?Press Return to close."
    exit 1
}
