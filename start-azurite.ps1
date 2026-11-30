# Start Azurite (Azure Storage Emulator).
# Thin wrapper: the logic lives in scripts/start-azurite.mjs (same as `npm run azurite`).
# Data location: $env:AZURITE_LOCATION, default C:\azurite.
Set-Location $PSScriptRoot
node scripts/start-azurite.mjs

# Made with Bob
