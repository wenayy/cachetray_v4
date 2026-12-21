#!/bin/sh
# Testing only: mark the newest CacheTray extension install as Pro in the live database.
# Use after loading the extension unpacked (each fresh load is a new install).
# Undo: UPDATE devices SET plan='free' WHERE id='<id>'
cd "$(dirname "$0")/../transfer-worker" || exit 1
npx wrangler d1 execute cachetray-transfers --remote --command \
  "UPDATE devices SET plan='pro' WHERE id = (SELECT id FROM devices WHERE platform='chrome-extension' ORDER BY created_at DESC LIMIT 1) RETURNING id, plan"
