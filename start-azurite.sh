#!/bin/bash
# Start Azurite (Azure Storage Emulator).
# Thin wrapper: the logic lives in scripts/start-azurite.mjs (same as `npm run azurite`).
# Data location: $AZURITE_LOCATION, default ~/.azurite.
cd "$(dirname "$0")" || exit 1
exec node scripts/start-azurite.mjs

# Made with Bob
