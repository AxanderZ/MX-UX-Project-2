#!/bin/sh
# Copies the logic the app shares with the website. Run after changing roads.js, trip.js,
# learn.js or roads.json. The scripts get a .txt ending because Xcode would otherwise try to compile them.
cd "$(dirname "$0")/.." || exit 1
cp assets/js/roads.js driver-app/Core/Shared/roads.js.txt
cp assets/js/trip.js driver-app/Core/Shared/trip.js.txt
cp assets/js/learn.js driver-app/Core/Shared/learn.js.txt
cp assets/data/roads.json driver-app/Core/Shared/roads.json
